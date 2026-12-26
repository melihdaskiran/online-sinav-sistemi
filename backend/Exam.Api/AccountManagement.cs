using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed partial class AccountManagement(IDbContextFactory<ExamDbContext> factory, TimeProvider clock, ExamTransactionGate transactionGate)
{
    public async Task<UserView[]> ListUsersAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await db.Users.AsNoTracking()
            .OrderBy(user => user.Name).ThenBy(user => user.Email)
            .Select(user => new UserView(user.Id, user.Email, user.Name, user.Role, user.Disabled))
            .ToArrayAsync(cancellation);
    }

    public async Task<InstructorLinksView> GetInstructorLinksAsync(
        string actorId, string loginId, string userId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await RequireAdminSessionAsync(db, actorId, loginId, cancellation);
        await RequireInstructorTargetAsync(db, userId, cancellation);

        var institutions = await InstructorInstitutions(db, userId)
            .Select(affiliation => affiliation.Institution).ToArrayAsync(cancellation);
        return await InstructorLinksAsync(db, userId, institutions.Order(StringComparer.Ordinal).ToArray(), cancellation);
    }

    public async Task<InstructorLinksView> SetInstructorInstitutionsAsync(
        string actorId, string loginId, string userId, SetInstructorInstitutionsRequest request,
        CancellationToken cancellation)
    {
        var institutions = ValidateInstitutions(request.Institutions);
        var expected = ValidateInstitutions(request.ExpectedInstitutions);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireAdminSessionAsync(db, actorId, loginId, cancellation);
        await RequireInstructorTargetAsync(db, userId, cancellation);
        var affiliations = await InstructorInstitutions(db, userId).ToArrayAsync(cancellation);
        var current = affiliations.Select(affiliation => affiliation.Institution).Order(StringComparer.Ordinal).ToArray();
        if (!current.SequenceEqual(institutions, StringComparer.Ordinal))
        {
            if (!current.SequenceEqual(expected, StringComparer.Ordinal))
            {
                throw new ApiError(409, "Kurum listesi değişti. Güncel listeyi açıp tekrar deneyin.");
            }

            var requested = institutions.ToHashSet(StringComparer.Ordinal);
            var existing = current.ToHashSet(StringComparer.Ordinal);
            db.InstructorAffiliations.RemoveRange(affiliations.Where(affiliation => !requested.Contains(affiliation.Institution)));
            db.InstructorAffiliations.AddRange(institutions.Where(institution => !existing.Contains(institution))
                .Select(institution => new InstructorAffiliation(userId, institution)));
            AddAudit(db, actorId, userId, "instructor_institutions_updated", clock.GetUtcNow());
            await db.SaveChangesAsync(cancellation);
        }

        var result = await InstructorLinksAsync(db, userId, institutions, cancellation);
        await transaction.CommitAsync(cancellation);
        return result;
    }

    private static IQueryable<InstructorAffiliation> InstructorInstitutions(ExamDbContext db, string instructorId) =>
        db.InstructorAffiliations.Where(affiliation => affiliation.InstructorId == instructorId);

    private static async Task<InstructorLinksView> InstructorLinksAsync(
        ExamDbContext db, string instructorId, string[] institutions, CancellationToken cancellation)
    {
        var lessons = await ClassDirectory.ForInstructor(db, instructorId).ToArrayAsync(cancellation);
        var labels = lessons.SelectMany(lesson => lesson.StudentIds.Select(id => (id, lesson.Label)))
            .ToLookup(item => item.id, item => item.Label);
        var classStudentIds = labels.Select(group => group.Key).ToArray();
        var groupedStudents = db.StudentGroups.Where(group => group.InstructorId == instructorId)
            .SelectMany(group => group.Members).Select(member => member.StudentId);
        var assignedStudents = db.Exams.Where(exam => exam.InstructorId == instructorId)
            .SelectMany(exam => exam.Assignments).Select(assignment => assignment.StudentId);

        var students = await (from student in db.Users.AsNoTracking()
                              where student.Role == ExamRoles.Student
                              let viaGroup = groupedStudents.Contains(student.Id)
                              let viaExam = assignedStudents.Contains(student.Id)
                              where viaGroup || viaExam || classStudentIds.Contains(student.Id)
                              orderby student.Name, student.Email
                              select new InstructorStudentLink(
                                  student.Id, student.Name, student.Email, student.Disabled, viaGroup, viaExam))
            .ToArrayAsync(cancellation);
        return new InstructorLinksView(institutions, students.Select(student =>
            labels.Contains(student.Id) ? student with { ClassLinks = labels[student.Id].ToArray() } : student).ToArray())
        {
            Assignments = lessons.Length == 0 ? null : lessons.Select(x => x.Label).ToArray()
        };
    }

    private async Task RequireAdminSessionAsync(
        ExamDbContext db, string actorId, string loginId, CancellationToken cancellation)
    {
        await RequireActiveAdminAsync(db, actorId, cancellation);
        var now = clock.GetUtcNow();
        if (!await db.LoginSessions.AnyAsync(
                login => login.Id == loginId && login.UserId == actorId && login.ExpiresAt > now, cancellation))
        {
            throw new ApiError(401, "Oturum artık geçerli değil.");
        }
    }

    private static async Task RequireInstructorTargetAsync(ExamDbContext db, string id, CancellationToken cancellation)
    {
        if (!await db.Users.AnyAsync(user => user.Id == id && user.Role == ExamRoles.Instructor, cancellation))
        {
            throw new ApiError(404, "Eğitmen bulunamadı.");
        }
    }

    private static string[] ValidateInstitutions(string?[]? values)
    {
        if (values is null or { Length: > 20 }) throw new ApiError(400, "En fazla 20 kurum girin.");

        var institutions = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var value in values)
        {
            if (value?.Trim() is not { Length: >= 2 and <= 160 } name || name.Any(char.IsControl))
            {
                throw new ApiError(400, "Her kurum adı 2–160 karakter içermelidir.");
            }
            if (!institutions.Add(name))
            {
                throw new ApiError(400, "Aynı kurum adını bir kez girin.");
            }
        }
        return institutions.Order(StringComparer.Ordinal).ToArray();
    }

    public async Task<UserView> CreateUserAsync(string actorId, CreateUserRequest request, CancellationToken cancellation)
    {
        var user = AccountRules.Create(request.Email, request.Name, request.Role, request.Password);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        if (await db.Users.AnyAsync(account => account.Email == user.Email, cancellation))
        {
            throw new ApiError(409, "Bu e-posta ile kayıtlı bir kullanıcı var.");
        }

        db.Users.Add(user);
        AddAudit(db, actorId, user.Id, "account_created", clock.GetUtcNow());
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return Accounts.View(user);
    }

    public async Task<UserView> SetStatusAsync(
        string actorId, string userId, SetUserStatusRequest request, CancellationToken cancellation)
    {
        if (request.Disabled is not bool disabled)
        {
            throw new ApiError(400, "Hesap durumu belirtilmelidir.");
        }

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        var user = await FindUserAsync(db, userId, cancellation);
        if (disabled && actorId == userId)
        {
            throw new ApiError(409, "Kendi hesabınızı devre dışı bırakamazsınız.");
        }
        if (disabled && user.Role == ExamRoles.Admin && !await db.Users.AnyAsync(
                account => account.Id != userId && account.Role == ExamRoles.Admin && !account.Disabled, cancellation))
        {
            throw new ApiError(409, "En az bir yönetici hesabı etkin kalmalıdır.");
        }

        if (user.Disabled != disabled)
        {
            user.Disabled = disabled;
            AddAudit(db, actorId, userId, disabled ? "account_disabled" : "account_enabled", clock.GetUtcNow());
            // Update the account row before revoking tickets so a concurrent login cannot be missed.
            await db.SaveChangesAsync(cancellation);
            await Accounts.RevokeUserCredentialsAsync(db, userId, cancellation);
            if (disabled) await db.InstructorApiKeys.Where(key => key.InstructorId == userId).ExecuteDeleteAsync(cancellation);
        }
        await transaction.CommitAsync(cancellation);
        return Accounts.View(user);
    }

    public async Task<RecoveryCodeView> IssueRecoveryAsync(string actorId, string userId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        var user = await FindUserAsync(db, userId, cancellation);
        if (user.Disabled)
        {
            throw new ApiError(409, "Devre dışı bir hesap için kurtarma kodu oluşturulamaz.");
        }

        var code = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var now = clock.GetUtcNow();
        var expiresAt = now.AddMinutes(15);
        await db.PasswordRecoveries.Where(recovery => recovery.UserId == userId).ExecuteDeleteAsync(cancellation);
        db.PasswordRecoveries.Add(new PasswordRecovery(userId, HashCode(code), expiresAt));
        AddAudit(db, actorId, userId, "recovery_issued", now);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return new RecoveryCodeView(code, expiresAt);
    }

    public async Task RecoverAsync(RecoverPasswordRequest request, CancellationToken cancellation)
    {
        var email = AccountRules.NormalizeEmail(request.Email);
        var code = request.Code?.Trim();
        if (email is null || code is not { Length: 43 }
            || !code.All(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_'))
        {
            throw InvalidRecovery();
        }
        AccountRules.ValidatePassword(request.NewPassword);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        var now = clock.GetUtcNow();
        var candidate = await (from user in db.Users.AsNoTracking()
                               join recovery in db.PasswordRecoveries.AsNoTracking() on user.Id equals recovery.UserId
                               where user.Email == email && !user.Disabled && recovery.ExpiresAt > now
                               select new { User = user, recovery.CodeHash }).SingleOrDefaultAsync(cancellation);
        if (candidate is null || !CryptographicOperations.FixedTimeEquals(candidate.CodeHash, HashCode(code)))
        {
            throw InvalidRecovery();
        }

        var userId = candidate.User.Id;
        var passwordHash = AccountRules.HashPassword(candidate.User, request.NewPassword);
        await db.Users.Where(user => user.Id == userId)
            .ExecuteUpdateAsync(update => update.SetProperty(user => user.PasswordHash, passwordHash), cancellation);
        await Accounts.RevokeUserCredentialsAsync(db, userId, cancellation);
        await db.InstructorApiKeys.Where(key => key.InstructorId == userId).ExecuteDeleteAsync(cancellation);
        AddAudit(db, null, userId, "recovery_used", now);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
    }

    public async Task<AccountAuditView[]> ListAuditAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await (from entry in db.AccountAuditEntries.AsNoTracking()
                      join target in db.Users on entry.TargetUserId equals target.Id
                      join actor in db.Users on entry.ActorUserId equals actor.Id into actors
                      from actor in actors.DefaultIfEmpty()
                      orderby entry.At descending, entry.Id descending
                      select new AccountAuditView(entry.Id, entry.Action, entry.At,
                          actor == null ? null : actor.Name, target.Name))
            .Take(100).ToArrayAsync(cancellation);
    }

    private static async Task RequireActiveAdminAsync(ExamDbContext db, string userId, CancellationToken cancellation)
    {
        if (!await db.Users.AnyAsync(user => user.Id == userId && !user.Disabled && user.Role == ExamRoles.Admin, cancellation))
        {
            throw new ApiError(403, "Bu işlem için yetkiniz yok.");
        }
    }

    private static async Task<ExamUser> FindUserAsync(ExamDbContext db, string id, CancellationToken cancellation) =>
        await db.Users.SingleOrDefaultAsync(user => user.Id == id, cancellation)
        ?? throw new ApiError(404, "Kullanıcı bulunamadı.");

    private static void AddAudit(ExamDbContext db, string? actorId, string targetId, string action, DateTimeOffset at) =>
        db.AccountAuditEntries.Add(new AccountAuditEntry(Guid.NewGuid().ToString("N"), actorId, targetId, action, at));

    private static byte[] HashCode(string code) => SHA256.HashData(Encoding.ASCII.GetBytes(code));

    private static ApiError InvalidRecovery() => new(400, "E-posta veya kurtarma kodu geçersiz ya da kodun süresi dolmuş.");
}
