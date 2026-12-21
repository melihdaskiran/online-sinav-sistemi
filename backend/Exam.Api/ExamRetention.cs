using System.Globalization;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal enum ExamRetentionMode
{
    Disabled,
    DryRun,
    Apply
}

internal sealed record ExamRetentionPolicy(ExamRetentionMode Mode, int Days)
{
    public static ExamRetentionPolicy Read(IConfiguration configuration)
    {
        var settings = configuration.GetSection("ExamRetention");
        var mode = (settings["Mode"] ?? "disabled").Trim().ToLowerInvariant() switch
        {
            "disabled" => ExamRetentionMode.Disabled,
            "dry-run" => ExamRetentionMode.DryRun,
            "apply" => ExamRetentionMode.Apply,
            _ => throw new InvalidOperationException("ExamRetention:Mode disabled, dry-run veya apply olmalıdır.")
        };
        if (mode == ExamRetentionMode.Disabled)
        {
            return new(mode, 0);
        }
        if (!int.TryParse(settings["Days"]?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var days) || days <= 0)
        {
            throw new InvalidOperationException("ExamRetention:Days etkin saklama işlemi için pozitif bir tam sayı olmalıdır.");
        }
        return new(mode, days);
    }
}

internal sealed class ExamRetention(
    IDbContextFactory<ExamDbContext> factory,
    TimeProvider clock,
    ExamTransactionGate transactionGate,
    ExamRetentionPolicy policy,
    ILogger<ExamRetention> logger) : BackgroundService
{
    private const int ApplyBatchSize = 100;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (policy.Mode == ExamRetentionMode.Disabled)
        {
            return;
        }

        using var timer = new PeriodicTimer(TimeSpan.FromDays(1), clock);
        do
        {
            try
            {
                await RunAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception failure)
            {
                logger.LogWarning(failure, "Sınav verisi saklama işlemi tamamlanamadı.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task RunAsync(CancellationToken cancellation)
    {
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);

        var now = clock.GetUtcNow();
        var cutoff = policy.Days <= (now - DateTimeOffset.MinValue).Days
            ? now.AddDays(-policy.Days)
            : DateTimeOffset.MinValue;
        var eligible = db.Exams.Where(exam => exam.Published && exam.ClosesAt <= cutoff && exam.ResultsPublishedAt <= cutoff
            && !db.Sessions.Any(session => session.ExamId == exam.Id
                && (session.Status != "submitted" && session.Status != "expired" && session.Status != "cancelled" || session.CompletedAt == null
                    || session.CompletedAt > cutoff || session.Deadline > cutoff)));

        if (policy.Mode == ExamRetentionMode.DryRun)
        {
            var examIds = eligible.Select(exam => exam.Id);
            var sessionIds = db.Sessions.Where(session => examIds.Contains(session.ExamId)).Select(session => session.Id);
            var exams = await eligible.LongCountAsync(cancellation);
            var sessions = await sessionIds.LongCountAsync(cancellation);
            var answers = await db.Set<AnswerRecord>().LongCountAsync(answer => sessionIds.Contains(answer.SessionId), cancellation);
            var events = await db.Set<EventRecord>().LongCountAsync(item => sessionIds.Contains(item.SessionId), cancellation);
            var assignments = await db.Set<ExamAssignment>().LongCountAsync(assignment => examIds.Contains(assignment.ExamId), cancellation);
            await transaction.CommitAsync(cancellation);
            logger.LogInformation("Sınav saklama önizlemesi ({Cutoff:O}): {Exams} sınav, {Sessions} oturum, {Answers} cevap, {Events} risk olayı, {Assignments} atama.",
                cutoff, exams, sessions, answers, events, assignments);
            return;
        }

        var selected = await eligible.OrderBy(exam => exam.ResultsPublishedAt).ThenBy(exam => exam.Id)
            .Take(ApplyBatchSize).Select(exam => exam.Id).ToArrayAsync(cancellation);
        // The exam FK is restrictive. Deleting its sessions cascades to their questions, answers and events.
        var removedSessions = await db.Sessions.Where(session => selected.Contains(session.ExamId)).ExecuteDeleteAsync(cancellation);
        var removedExams = await db.Exams.Where(exam => selected.Contains(exam.Id)).ExecuteDeleteAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        logger.LogInformation("Sınav saklama temizliği ({Cutoff:O}): {Exams} sınav ve {Sessions} oturum silindi.",
            cutoff, removedExams, removedSessions);
    }
}
