using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed partial class AccountManagement
{
    private sealed record ImportAction(RosterRow Row, string Email, ExamUser? User, string ClassName, string? Course);
    private sealed record ImportPlan(RosterResult Result, AcademicPeriod Period, List<ImportAction> Actions);

    public async Task<RosterResult> PreviewRosterAsync(RosterBatch batch, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        return (await PlanRosterAsync(db, batch, ct)).Result;
    }

    private static async Task<ImportPlan> PlanRosterAsync(ExamDbContext db, RosterBatch batch, CancellationToken ct)
    {
        if (batch.Kind is not ("students" or "teachers") || batch.Rows is not { Length: >= 1 and <= 100 } rows)
            throw new ApiError(400, "Liste türünü ve 1–100 satır girin.");
        if (RosterLabel(batch.Institution, 160) is not { } institution || RosterLabel(batch.Term, 80) is not { } term)
            throw new ApiError(400, "Kurum ve dönem seçin.");
        var institutionKey = RosterKey(institution);
        var termKey = RosterKey(term);
        var period = await db.AcademicPeriods
            .Include(x => x.Classes).ThenInclude(x => x.Members)
            .Include(x => x.Classes).ThenInclude(x => x.Lessons)
            .AsSplitQuery().SingleOrDefaultAsync(x => x.InstitutionKey == institutionKey && x.TermKey == termKey, ct)
            ?? throw new ApiError(404, "Kurum ve dönem bulunamadı.");
        var teachers = batch.Kind == "teachers";
        var registeredEmails = rows.Select(r => AccountRules.NormalizeEmail(r?.Email)).OfType<string>().Distinct().ToArray();
        var users = await db.Users.AsNoTracking().Where(u => registeredEmails.Contains(u.Email)).ToDictionaryAsync(u => u.Email, ct);
        var classes = period.Classes.ToDictionary(c => c.NameKey);
        var seen = new HashSet<(string Email, string Room, string? Course)>();
        var newUsers = new HashSet<string>();
        var actions = new List<ImportAction>();
        RosterRowResult Inspect(RosterRow? row)
        {
            if (AccountRules.NormalizeEmail(row?.Email) is not { } email)
                return new("error", "Geçerli bir e-posta girin.", "email");
            if (RosterLabel(row!.ClassName) is not { } name)
                return new("error", "Sınıf adı girin (en fazla 120 karakter).", "className");
            var key = RosterKey(name);
            var room = classes.GetValueOrDefault(key);
            var user = users.GetValueOrDefault(email);
            var course = teachers ? RosterLabel(row.Course) : null;
            if (teachers && course is null)
                return new("error", "Ders adı girin (en fazla 120 karakter).", "course");
            if (teachers && room is null)
                return new("error", "Sınıf bu dönemde bulunamadı.", "className");
            if (row.StudentIds is { } selected)
            {
                if (!teachers || !selected.ToHashSet().IsSubsetOf(room!.Members.Select(m => m.StudentId)))
                    return new("error", "Yalnızca bu sınıfın öğrencilerini seçebilirsiniz.", "className");
            }
            if (teachers && user is null)
                return new("error", "Önce eğitmen hesabını oluşturun.", "email");
            if (user is not null && (user.Disabled || user.Role != (teachers ? ExamRoles.Instructor : ExamRoles.Student)))
                return new("error", teachers ? "Etkin bir eğitmen hesabı gerekli." : "Etkin bir öğrenci hesabı gerekli.", "email");

            var courseKey = course is null ? null : RosterKey(course);
            if (user is null && !newUsers.Contains(email))
            {
                if (row.Name?.Trim() is not { Length: >= 2 and <= 120 } displayName || displayName.Any(char.IsControl))
                    return new("error", "Yeni hesap için 2–120 karakterlik ad soyad girin.", "name");
                if (row.Password is not { Length: >= 14 and <= 256 } password ||
                    string.IsNullOrWhiteSpace(password) || password.Contains('\r') || password.Contains('\n'))
                    return new("error", "Yeni hesap için tek satırlık 14–256 karakterlik parola girin.", "password");
            }
            if (!seen.Add((email, key, courseKey))) return new("skip", "Listede tekrar ediyor.");
            if (teachers && room!.Lessons.Any(l => l.InstructorId == user!.Id && l.CourseKey == courseKey))
                return new("skip", "Ders zaten bağlı. Mevcut seçimi korunur.");
            if (!teachers && room is not null && room.Members.Any(m => m.StudentId == user?.Id))
                return new("skip", "Öğrenci zaten bu sınıfta.");
            actions.Add(new(row, email, user, name, course));
            if (user is null && newUsers.Add(email)) return new("new", "Yeni hesap ve sınıf üyeliği");
            return new("link", teachers ? "Derse bağlanacak" : "Sınıfa eklenecek");
        }

        var checks = rows.Select(Inspect).ToArray();
        return new(new(newUsers.Count, actions.Count, checks.Count(r => r.Status == "skip"), checks), period, actions);
    }

    public async Task<RosterResult> ImportRosterAsync(string actor, string login, RosterBatch batch, CancellationToken ct)
    {
        // Validate and hash new passwords before taking the shared exam write lock.
        await using var snapshot = await factory.CreateDbContextAsync(ct);
        await RequireAdminSessionAsync(snapshot, actor, login, ct);
        var preview = await PlanRosterAsync(snapshot, batch, ct);
        if (preview.Result.Rows.Any(r => r.Status == "error"))
            throw new ApiError(400, "Önizlemedeki hatalı satırları düzeltin.");
        var accounts = new Dictionary<string, ExamUser>();
        foreach (var action in preview.Actions.Where(a => a.User is null).DistinctBy(a => a.Email))
        {
            ct.ThrowIfCancellationRequested();
            accounts.Add(action.Email, AccountRules.Create(action.Email, action.Row.Name, ExamRoles.Student, action.Row.Password));
        }
        return await ChangeRosterAsync(actor, login, async db =>
        {
            var plan = await PlanRosterAsync(db, batch, ct);
            if (!plan.Result.Rows.SequenceEqual(preview.Result.Rows))
                throw new ApiError(409, "Kayıtlar değişti. Listeyi tekrar önizleyin.");
            var now = clock.GetUtcNow();
            db.Users.AddRange(accounts.Values);
            foreach (var user in accounts.Values) AddAudit(db, actor, user.Id, "account_created", now);
            var classes = plan.Period.Classes.ToDictionary(x => x.NameKey);
            foreach (var action in plan.Actions)
            {
                var userId = (action.User ?? accounts[action.Email]).Id;
                var key = RosterKey(action.ClassName);
                if (!classes.TryGetValue(key, out var room))
                {
                    room = new SchoolClass { PeriodId = plan.Period.Id, Name = action.ClassName, NameKey = key };
                    db.SchoolClasses.Add(room);
                    classes.Add(key, room);
                }
                if (action.Course is { } course)
                {
                    var assignment = new TeachingAssignment
                    {
                        ClassId = room.Id, InstructorId = userId, Course = course, CourseKey = RosterKey(course),
                        AllStudents = action.Row.StudentIds is null
                    };
                    assignment.Members.AddRange((action.Row.StudentIds ?? []).Distinct()
                        .Select(studentId => new LessonMember(assignment.Id, studentId)));
                    db.TeachingAssignments.Add(assignment);
                    AddAudit(db, actor, userId, "lesson_assigned", now);
                }
                else
                {
                    db.Add(new ClassMember(room.Id, userId));
                    AddAudit(db, actor, userId, "class_member_added", now);
                }
            }
            return plan.Result;
        }, ct);
    }
}
