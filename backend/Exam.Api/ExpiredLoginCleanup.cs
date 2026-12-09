using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class ExpiredLoginCleanup(
    IDbContextFactory<ExamDbContext> factory, TimeProvider clock, ILogger<ExpiredLoginCleanup> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), clock);
        do
        {
            try
            {
                await using var db = await factory.CreateDbContextAsync(stoppingToken);
                var now = clock.GetUtcNow();
                await db.LoginSessions.Where(session => session.ExpiresAt <= now).ExecuteDeleteAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Süresi dolan giriş oturumları temizlenemedi.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
