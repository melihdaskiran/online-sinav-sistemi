using System.Globalization;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed partial class AccountManagement
{
    private static string? RosterLabel(string? value, int limit = 120)
    {
        if (value is null || value.Any(char.IsControl)) return null;
        var clean = string.Join(' ', value.Normalize().Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return clean.Length >= 1 && clean.Length <= limit ? clean : null;
    }

    private static string RosterKey(string value) =>
        value.ToUpper(CultureInfo.GetCultureInfo("tr-TR")).Replace('İ', 'I');

    private async Task<T> ChangeRosterAsync<T>(string actorId, string loginId, Func<ExamDbContext, Task<T>> change,
        CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireAdminSessionAsync(db, actorId, loginId, cancellation);
        var result = await change(db);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return result;
    }

    public async Task<object> RosterAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        var periods = await db.AcademicPeriods.AsNoTracking().OrderBy(x => x.Institution).ThenByDescending(x => x.Term)
            .Select(x => new RosterPeriodView(x.Id, x.Institution, x.Term)).ToArrayAsync(cancellation);
        var existing = await db.InstructorAffiliations.Select(a => a.Institution).Distinct().ToArrayAsync(cancellation);
        return new { periods, institutions = periods.Select(x => x.Institution).Concat(existing)
            .DistinctBy(RosterKey).Order().ToArray() };
    }

    public async Task<object> ClassesAsync(string periodId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await db.SchoolClasses.AsNoTracking().Where(x => x.PeriodId == periodId).OrderBy(x => x.NameKey)
            .Select(x => new
            {
                x.Id, x.Name,
                studentIds = x.Members.Select(m => m.StudentId).ToArray(),
                lessons = x.Lessons.OrderBy(a => a.CourseKey).Select(a => new
                {
                    a.Id, a.InstructorId, a.Course, a.AllStudents,
                    studentIds = a.Members.Select(m => m.StudentId).ToArray()
                }).ToArray()
            }).AsSplitQuery().ToArrayAsync(cancellation);
    }

    public Task<RosterPeriodView> AddPeriodAsync(string actor, string login, RosterPeriodRequest request, CancellationToken ct)
    {
        var institution = RosterLabel(request.Institution, 160);
        var term = RosterLabel(request.Term, 80);
        if (institution is not { Length: >= 2 } || term is null)
            throw new ApiError(400, "Kurum (2–160 karakter) ve dönem (1–80 karakter) girin.");
        return ChangeRosterAsync(actor, login, async db =>
        {
            var key = RosterKey(institution);
            var termKey = RosterKey(term);
            if (await db.AcademicPeriods.AnyAsync(p => p.InstitutionKey == key && p.TermKey == termKey, ct))
                throw new ApiError(409, "Bu kurumda aynı dönem zaten kayıtlı.");
            var name = await db.AcademicPeriods.Where(p => p.InstitutionKey == key).Select(p => p.Institution)
                .FirstOrDefaultAsync(ct) ?? institution;
            var period = new AcademicPeriod { Institution = name, Term = term, InstitutionKey = key, TermKey = termKey };
            db.AcademicPeriods.Add(period);
            AddAudit(db, actor, actor, "period_created", clock.GetUtcNow());
            return new RosterPeriodView(period.Id, period.Institution, term);
        }, ct);
    }

    public Task<string> AddClassAsync(string actor, string login, string periodId, RosterClassRequest request,
        CancellationToken ct) => ChangeRosterAsync(actor, login, async db =>
    {
        var name = RosterLabel(request.Name) ?? throw new ApiError(400, "Sınıf adı 1–120 karakter olmalıdır.");
        if (!await db.AcademicPeriods.AnyAsync(p => p.Id == periodId, ct))
            throw new ApiError(404, "Dönem bulunamadı.");
        var key = RosterKey(name);
        if (await db.SchoolClasses.AnyAsync(x => x.PeriodId == periodId && x.NameKey == key, ct))
            throw new ApiError(409, "Bu dönemde aynı sınıf zaten kayıtlı.");
        var room = new SchoolClass { PeriodId = periodId, Name = name, NameKey = key };
        db.SchoolClasses.Add(room);
        AddAudit(db, actor, actor, "class_created", clock.GetUtcNow());
        return room.Id;
    }, ct);

    public Task<bool> RemoveClassStudentAsync(string actor, string login, string classId, string studentId,
        CancellationToken ct) => ChangeRosterAsync(actor, login, async db =>
    {
        var member = await db.Set<ClassMember>().FindAsync([classId, studentId], ct)
            ?? throw new ApiError(404, "Öğrenci sınıfta bulunamadı.");
        var lessons = db.TeachingAssignments.Where(a => a.ClassId == classId).Select(a => a.Id);
        await db.Set<LessonMember>().Where(m => m.StudentId == studentId && lessons.Contains(m.AssignmentId))
            .ExecuteDeleteAsync(ct);
        db.Remove(member);
        AddAudit(db, actor, studentId, "class_member_removed", clock.GetUtcNow());
        return true;
    }, ct);

    public Task<bool> ChangeLessonAsync(string actor, string login, string lessonId, LessonSelection? request,
        CancellationToken ct) => ChangeRosterAsync(actor, login, async db =>
    {
        var lesson = await db.TeachingAssignments.Include(a => a.Members).SingleOrDefaultAsync(a => a.Id == lessonId, ct)
            ?? throw new ApiError(404, "Ders bağlantısı bulunamadı.");
        if (request is null)
        {
            db.Remove(lesson);
        }
        else
        {
            var roster = await db.Set<ClassMember>().Where(m => m.ClassId == lesson.ClassId)
                .Select(m => m.StudentId).ToArrayAsync(ct);
            var previous = lesson.Members.Select(m => m.StudentId).ToHashSet();
            if (request.ExpectedAllStudents != lesson.AllStudents ||
                !previous.SetEquals(request.ExpectedStudentIds ?? []) ||
                !roster.ToHashSet().SetEquals(request.ExpectedRoster ?? []))
                throw new ApiError(409, "Sınıf veya ders listesi değişti. Listeyi yenileyip tekrar deneyin.");
            var selected = (request.StudentIds ?? []).ToHashSet();
            if (!selected.IsSubsetOf(roster))
                throw new ApiError(400, "Yalnızca bu sınıftaki öğrencileri seçebilirsiniz.");
            lesson.AllStudents = request.StudentIds is null;
            db.RemoveRange(lesson.Members.Where(member => !selected.Contains(member.StudentId)));
            db.AddRange(selected.Except(previous).Select(id => new LessonMember(lesson.Id, id)));
        }
        AddAudit(db, actor, lesson.InstructorId, request is null ? "lesson_removed" : "lesson_updated", clock.GetUtcNow());
        return true;
    }, ct);
}
