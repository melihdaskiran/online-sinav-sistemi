using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class StudentGroups(IDbContextFactory<ExamDbContext> factory, ExamTransactionGate transactionGate)
{
    private const int MaximumGroupSize = 100;
    private const int MaximumExamStudents = 200;

    public async Task<StudentGroupView[]> ListAsync(string instructorId, CancellationToken cancellationToken)
    {
        await using var db = await factory.CreateDbContextAsync(cancellationToken);
        var groups = await db.StudentGroups.AsNoTracking().Include(group => group.Members)
            .Where(group => group.InstructorId == instructorId)
            .OrderBy(group => group.NormalizedName)
            .ToArrayAsync(cancellationToken);
        var available = groups.Concat(ClassDirectory.AsGroups(db, instructorId)).ToArray();
        var studentIds = available.SelectMany(group => group.Members).Select(member => member.StudentId).Distinct().ToArray();
        var students = await db.Users.AsNoTracking().Where(user => studentIds.Contains(user.Id))
            .Select(user => new GroupStudentView(user.Id, user.Email, user.Name))
            .ToDictionaryAsync(student => student.Id, cancellationToken);
        return available.Select(group => ToView(group, group.Members.Select(member => students[member.StudentId]))).ToArray();
    }

    public async Task<StudentGroupView> CreateAsync(string instructorId, CreateStudentGroupRequest request,
        CancellationToken cancellationToken)
    {
        if (request.Name?.Trim() is not { Length: >= 2 and <= 120 } name || name.Any(char.IsControl))
        {
            throw new ApiError(400, "Grup adı 2–120 karakter içermelidir.");
        }
        var emails = NormalizeGroupEmails(request.StudentEmails);
        var normalizedName = name.Normalize(NormalizationForm.FormC).ToUpperInvariant();

        await using var db = await factory.CreateDbContextAsync(cancellationToken);
        using var lease = await transactionGate.EnterAsync(cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellationToken);
        await RequireEnabledInstructorAsync(db, instructorId, cancellationToken);
        if (await db.StudentGroups.AnyAsync(group => group.InstructorId == instructorId && group.NormalizedName == normalizedName,
                cancellationToken))
        {
            throw new ApiError(409, "Bu adla bir öğrenci grubunuz zaten var.");
        }

        var students = await FindGroupStudentsAsync(db, emails, cancellationToken);
        var group = new StudentGroup
        {
            Id = Guid.NewGuid().ToString("N"),
            InstructorId = instructorId,
            Name = name,
            NormalizedName = normalizedName
        };
        group.Members.AddRange(students.Select(student => new StudentGroupMember(group.Id, student.Id)));
        db.StudentGroups.Add(group);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return ToView(group, students);
    }

    public async Task<StudentGroupView> ReplaceStudentsAsync(string instructorId, string groupId,
        ReplaceGroupStudentsRequest request, CancellationToken cancellationToken)
    {
        var emails = NormalizeGroupEmails(request.StudentEmails);
        await using var db = await factory.CreateDbContextAsync(cancellationToken);
        using var lease = await transactionGate.EnterAsync(cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellationToken);
        await RequireEnabledInstructorAsync(db, instructorId, cancellationToken);
        var group = await db.StudentGroups.Include(candidate => candidate.Members)
            .SingleOrDefaultAsync(candidate => candidate.InstructorId == instructorId && candidate.Id == groupId,
                cancellationToken) ?? throw GroupNotFound();
        var students = await FindGroupStudentsAsync(db, emails, cancellationToken);
        var studentIds = students.Select(student => student.Id).ToHashSet(StringComparer.Ordinal);
        group.Members.RemoveAll(member => !studentIds.Contains(member.StudentId));
        studentIds.ExceptWith(group.Members.Select(member => member.StudentId));
        group.Members.AddRange(studentIds.Select(studentId => new StudentGroupMember(group.Id, studentId)));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return ToView(group, students);
    }

    public static HashSet<string> ResolveMembers(ExamState state, string instructorId, string?[]? groupIds,
        string?[]? studentEmails)
    {
        if (groupIds is { Length: > 100 } || studentEmails is { Length: > MaximumExamStudents })
        {
            throw AssignmentCountInvalid();
        }

        var emails = NormalizeEmails(studentEmails ?? [], rejectDuplicates: true);
        var eligibleStudents = state.Users.Where(user => user.Role == ExamRoles.Student && !user.Disabled).ToArray();
        var studentIds = eligibleStudents.Where(user => emails.Contains(user.Email))
            .Select(user => user.Id).ToHashSet(StringComparer.Ordinal);
        if (studentIds.Count != emails.Count)
        {
            throw UnknownStudent();
        }

        var groups = state.Groups.Where(group => group.InstructorId == instructorId).ToDictionary(group => group.Id);
        foreach (var groupId in groupIds ?? [])
        {
            if (groupId is null || !groups.TryGetValue(groupId, out var group))
            {
                throw GroupNotFound();
            }
            studentIds.UnionWith(group.Members.Select(member => member.StudentId));
        }

        if (studentIds.Count is < 1 or > MaximumExamStudents)
        {
            throw AssignmentCountInvalid();
        }
        var eligibleIds = eligibleStudents.Select(student => student.Id).ToHashSet(StringComparer.Ordinal);
        if (!studentIds.IsSubsetOf(eligibleIds))
        {
            throw UnknownStudent();
        }
        return studentIds;
    }

    private static HashSet<string> NormalizeGroupEmails(string?[]? rawEmails)
    {
        if (rawEmails is null || rawEmails.Length > MaximumGroupSize)
        {
            throw new ApiError(400, "Grup için en fazla 100 öğrenci e-posta adresi girin.");
        }
        return NormalizeEmails(rawEmails, rejectDuplicates: false);
    }

    private static HashSet<string> NormalizeEmails(string?[] rawEmails, bool rejectDuplicates)
    {
        var emails = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in rawEmails)
        {
            if (AccountRules.NormalizeEmail(raw) is not { } email)
            {
                throw new ApiError(400, "Öğrenci e-posta adresleri geçerli olmalıdır.");
            }
            if (!emails.Add(email) && rejectDuplicates)
            {
                throw new ApiError(400, "Öğrenci e-posta adresleri benzersiz olmalıdır.");
            }
        }
        return emails;
    }

    private static async Task<GroupStudentView[]> FindGroupStudentsAsync(ExamDbContext db, HashSet<string> emails,
        CancellationToken cancellationToken)
    {
        if (emails.Count == 0)
        {
            return [];
        }
        var addresses = emails.ToArray();
        var students = await db.Users.AsNoTracking()
            .Where(user => user.Role == ExamRoles.Student && !user.Disabled && addresses.Contains(user.Email))
            .Select(user => new GroupStudentView(user.Id, user.Email, user.Name))
            .ToArrayAsync(cancellationToken);
        if (students.Length != addresses.Length)
        {
            throw UnknownStudent();
        }
        return students;
    }

    private static StudentGroupView ToView(StudentGroup group, IEnumerable<GroupStudentView> students) =>
        new(group.Id, group.Name, students.OrderBy(student => student.Email, StringComparer.Ordinal).ToArray());

    private static async Task RequireEnabledInstructorAsync(ExamDbContext db, string instructorId,
        CancellationToken cancellationToken)
    {
        if (!await db.Users.AnyAsync(user => user.Id == instructorId && user.Role == ExamRoles.Instructor && !user.Disabled,
                cancellationToken))
        {
            throw new ApiError(403, "Bu işlem için yetkiniz yok.");
        }
    }

    private static ApiError GroupNotFound() => new(404, "Öğrenci grubu bulunamadı.");
    private static ApiError UnknownStudent() => new(400, "Her e-posta etkin bir öğrenci hesabına ait olmalıdır.");
    private static ApiError AssignmentCountInvalid() => new(400, $"Sınav için 1–{MaximumExamStudents} öğrenci atanmalıdır.");
}
