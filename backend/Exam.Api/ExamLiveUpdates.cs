using System.Collections.Concurrent;
using System.Threading.Channels;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class ExamLiveUpdates(
    IDbContextFactory<ExamDbContext> factory,
    IHubContext<ExamLiveHub> hub,
    TimeProvider clock,
    ILogger<ExamLiveUpdates> logger) : BackgroundService
{
    private const int QueueCapacity = 256;

    // The database is authoritative. These bounded hints do not need delivery acknowledgments.
    private readonly Channel<string> changes = Channel.CreateBounded<string>(new BoundedChannelOptions(QueueCapacity)
    {
        SingleReader = true,
        FullMode = BoundedChannelFullMode.DropOldest
    });
    private readonly ConcurrentDictionary<string, Subscription> subscriptions = new();

    public void Publish(string examId) => changes.Writer.TryWrite(examId);

    public async Task<bool> WatchAsync(
        string connectionId, string examId, string userId, string loginSessionId, CancellationToken cancellation)
    {
        var ticket = new LoginTicket(loginSessionId, userId);
        var allowed = await ActiveTicketsAsync(examId, [loginSessionId], cancellation);
        if (!allowed.Contains(ticket))
        {
            return false;
        }

        cancellation.ThrowIfCancellationRequested();
        var subscription = new Subscription(examId, ticket);
        subscriptions[connectionId] = subscription;
        if (cancellation.IsCancellationRequested)
        {
            subscriptions.TryRemove(new KeyValuePair<string, Subscription>(connectionId, subscription));
            return false;
        }
        return true;
    }

    public void Unwatch(string connectionId) => subscriptions.TryRemove(connectionId, out _);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (await changes.Reader.WaitToReadAsync(stoppingToken))
        {
            var changedExams = new HashSet<string>();
            for (var position = 0; position < QueueCapacity && changes.Reader.TryRead(out var examId); position++)
            {
                changedExams.Add(examId);
            }

            foreach (var examId in changedExams)
            {
                try
                {
                    await NotifyAsync(examId, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    return;
                }
                catch (Exception exception)
                {
                    logger.LogWarning(exception, "Canlı sınav güncellemesi iletilemedi.");
                }
            }
        }
    }

    private async Task NotifyAsync(string examId, CancellationToken cancellation)
    {
        var watchers = subscriptions.Where(entry => entry.Value.ExamId == examId).ToArray();
        if (watchers.Length == 0)
        {
            return;
        }

        var sessionIds = watchers.Select(entry => entry.Value.Ticket.Id).Distinct().ToArray();
        var allowed = await ActiveTicketsAsync(examId, sessionIds, cancellation);
        var activeConnections = new List<string>();
        foreach (var watcher in watchers)
        {
            if (!allowed.Contains(watcher.Value.Ticket))
            {
                subscriptions.TryRemove(watcher);
            }
            else if (subscriptions.TryGetValue(watcher.Key, out var current) && ReferenceEquals(current, watcher.Value))
            {
                activeConnections.Add(watcher.Key);
            }
        }

        if (activeConnections.Count > 0)
        {
            using var sendTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            sendTimeout.CancelAfter(TimeSpan.FromSeconds(2));
            await hub.Clients.Clients(activeConnections).SendAsync("ExamChanged", sendTimeout.Token);
        }
    }

    private async Task<HashSet<LoginTicket>> ActiveTicketsAsync(
        string examId, string[] sessionIds, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        var now = clock.GetUtcNow();
        var tickets = await (from exam in db.Exams
                             join owner in db.Users on exam.InstructorId equals owner.Id
                             join session in db.LoginSessions on owner.Id equals session.UserId
                             where exam.Id == examId && owner.Role == ExamRoles.Instructor && !owner.Disabled &&
                                 session.ExpiresAt > now && sessionIds.Contains(session.Id)
                             select new LoginTicket(session.Id, session.UserId)).ToArrayAsync(cancellation);
        return tickets.ToHashSet();
    }

    private sealed class Subscription(string examId, LoginTicket ticket)
    {
        public string ExamId { get; } = examId;
        public LoginTicket Ticket { get; } = ticket;
    }

    private readonly record struct LoginTicket(string Id, string UserId);
}
