using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class PostgresExamStore : IExamStore
{
    // Use one application-specific lock in the current database. Reads can also reconcile deadlines.
    internal const string TransactionLock = "SELECT pg_advisory_xact_lock(726201544, 1)";
    private const string StartupLock = "SELECT pg_advisory_lock(726201544, 1)";
    private const string StartupUnlock = "SELECT pg_advisory_unlock(726201544, 1)";

    private readonly IDbContextFactory<ExamDbContext> factory;
    private readonly TimeProvider clock;
    private readonly ExamTransactionGate transactionGate;

    public PostgresExamStore(IDbContextFactory<ExamDbContext> factory, TimeProvider clock,
        IConfiguration configuration, ExamTransactionGate transactionGate)
    {
        this.factory = factory;
        this.clock = clock;
        this.transactionGate = transactionGate;

        using var db = factory.CreateDbContext();
        db.Database.OpenConnection();
        db.Database.ExecuteSqlRaw(StartupLock);
        try
        {
            db.Database.Migrate();
            using var transaction = db.Database.BeginTransaction();
            if (db.Users.Any(user => user.Id.StartsWith("demo-")))
            {
                throw new InvalidOperationException("Önceki demo veritabanı algılandı. Yeni sürüm için ayrı bir PostgreSQL veritabanı kullanın.");
            }
            if (!db.Users.Any(user => user.Role == ExamRoles.Admin))
            {
                var administrator = AccountRules.Create(
                    configuration["ExamBootstrap:Email"],
                    configuration["ExamBootstrap:Name"],
                    ExamRoles.Admin,
                    configuration["ExamBootstrap:Password"]);
                if (db.Users.Any(user => user.Email.ToLower() == administrator.Email))
                {
                    throw new InvalidOperationException("İlk yönetici için kullanılmamış bir e-posta adresi girin.");
                }
                db.Users.Add(administrator);
                db.SaveChanges();
            }
            transaction.Commit();
        }
        finally
        {
            db.Database.ExecuteSqlRaw(StartupUnlock);
        }
    }

    public TResult Read<TResult>(Func<ExamState, TResult> query) => query(ReadState());

    private ExamState ReadState()
    {
        using var lease = transactionGate.Enter();
        using var db = factory.CreateDbContext();
        using var transaction = db.Database.BeginTransaction();
        db.Database.ExecuteSqlRaw(TransactionLock);

        var now = UtcNow();
        var (state, sessionRecords) = Load(db);
        if (state.Sessions.Any(session => SessionExpiry.IsExpired(session, now)))
        {
            SessionExpiry.Complete(state, now);
            Persist(db, state, sessionRecords);
        }
        transaction.Commit();
        return state;
    }

    public TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change)
    {
        using var lease = transactionGate.Enter();
        using var db = factory.CreateDbContext();
        using var transaction = db.Database.BeginTransaction();
        db.Database.ExecuteSqlRaw(TransactionLock);

        var now = UtcNow();
        var (state, sessionRecords) = Load(db);
        SessionExpiry.Complete(state, now);
        var result = change(state, now);
        Persist(db, state, sessionRecords);
        transaction.Commit();
        return result;
    }

    private DateTimeOffset UtcNow()
    {
        // PostgreSQL timestamps have microsecond precision; match it before returning new values.
        var ticks = clock.GetUtcNow().UtcTicks;
        return new DateTimeOffset(ticks - ticks % 10, TimeSpan.Zero);
    }

    private static (ExamState State, Dictionary<string, SessionRecord> Records) Load(ExamDbContext db)
    {
        var sessions = db.Sessions
            .Include(session => session.SelectedQuestions)
            .Include(session => session.Answers)
            .Include(session => session.Events)
            .AsSplitQuery()
            .OrderBy(session => session.Id)
            .ToDictionary(session => session.Id);

        var state = new ExamState
        {
            Users = db.Users.OrderBy(user => user.Id).ToList(),
            Groups = db.StudentGroups.Include(group => group.Members).OrderBy(group => group.Id).ToList(),
            Questions = db.Questions.OrderBy(question => question.Id).ToList(),
            Exams = db.Exams.Include(exam => exam.Assignments).OrderBy(exam => exam.Id).ToList(),
            Sessions = sessions.Values.Select(session => session.ToSession()).ToList()
        };
        return (state, sessions);
    }

    private static void Persist(ExamDbContext db, ExamState state, Dictionary<string, SessionRecord> records)
    {
        AddNew(db, state.Users);
        AddNew(db, state.Questions);
        AddNew(db, state.Exams);

        foreach (var session in state.Sessions)
        {
            if (!records.TryGetValue(session.Id, out var record))
            {
                record = new SessionRecord
                {
                    Id = session.Id,
                    ExamId = session.ExamId,
                    StudentId = session.StudentId,
                    Deadline = session.Deadline.ToUniversalTime()
                };
                db.Sessions.Add(record);
            }
            record.Apply(session);
        }
        db.SaveChanges();
    }

    private static void AddNew<TEntity>(ExamDbContext db, IEnumerable<TEntity> items) where TEntity : class
    {
        foreach (var item in items)
        {
            if (db.Entry(item).State == EntityState.Detached)
            {
                db.Add(item);
            }
        }
    }
}
