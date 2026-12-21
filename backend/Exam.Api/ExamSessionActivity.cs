using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class ExamSessionActivity(IDbContextFactory<ExamDbContext> factory, TimeProvider clock,
    ExamTransactionGate transactionGate)
{
    private static readonly TimeSpan ParallelActivityWindow = TimeSpan.FromSeconds(30);
    // Reserve one server-only slot even when the browser has used its full event allowance.
    private const int MaximumEvents = 251;
    private const string ParallelLoginEvent = "parallel_login";

    public async Task<string?> RecordAsync(string studentId, string loginId, string attemptId,
        CancellationToken cancellationToken)
    {
        using var lease = await transactionGate.EnterStudentAsync(studentId, cancellationToken);
        await using var db = await factory.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await PostgresExamStore.LockStudentTransactionAsync(db, studentId, cancellationToken);

        var session = await db.Sessions.SingleOrDefaultAsync(item => item.Id == attemptId && item.StudentId == studentId,
            cancellationToken) ?? throw new ApiError(404, "Sınav oturumu bulunamadı.");
        var now = clock.GetUtcNow();
        var recentLogin = session.LastActivityLoginId != loginId && session.LastActivityAt is { } previousActivity
            && previousActivity <= now && now - previousActivity <= ParallelActivityWindow
            ? session.LastActivityLoginId
            : null;

        // Both logins must be valid in the same database snapshot. Revoked and expired logins do not count.
        var liveLogins = await (from login in db.LoginSessions
                               join user in db.Users on login.UserId equals user.Id
                               where user.Id == studentId && user.Role == ExamRoles.Student && !user.Disabled
                                   && login.ExpiresAt > now && (login.Id == loginId || login.Id == recentLogin)
                               select login.Id).ToArrayAsync(cancellationToken);
        if (!liveLogins.Contains(loginId, StringComparer.Ordinal))
        {
            throw new ApiError(401, "Giriş yapın.");
        }
        if (session.Status == "cancelled")
        {
            throw new ApiError(410, "Bu sınav oturumu eğitmen tarafından iptal edildi.");
        }
        if (session.Status != "active" || session.Deadline <= now)
        {
            return null;
        }

        session.LastActivityLoginId = loginId;
        session.LastActivityAt = now;

        string? changedExamId = null;
        if (recentLogin is not null && liveLogins.Contains(recentLogin, StringComparer.Ordinal))
        {
            var events = db.Set<EventRecord>().Where(item => item.SessionId == session.Id);
            if (!await events.AnyAsync(item => item.Type == ParallelLoginEvent, cancellationToken))
            {
                var position = await events.CountAsync(cancellationToken);
                if (position < MaximumEvents)
                {
                    db.Add(new EventRecord(session.Id, Guid.NewGuid().ToString("N"), ParallelLoginEvent, now, position));
                    changedExamId = session.ExamId;
                }
            }
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return changedExamId;
    }
}
