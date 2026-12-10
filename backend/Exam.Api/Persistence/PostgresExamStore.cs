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
            TrackChanges(db, state, sessionRecords);
            db.SaveChanges();
        }
        transaction.Commit();
        return state;
    }

    public TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change, string? courseCatalogInstructorId = null)
    {
        using var lease = transactionGate.Enter();
        using var db = factory.CreateDbContext();
        using var transaction = db.Database.BeginTransaction();
        db.Database.ExecuteSqlRaw(TransactionLock);

        var now = UtcNow();
        var (state, sessionRecords) = Load(db, courseCatalogInstructorId);
        SessionExpiry.Complete(state, now);
        var result = change(state, now);
        TrackChanges(db, state, sessionRecords);
        db.SaveChanges();
        transaction.Commit();
        return result;
    }

    public async Task<TResult> ReadScopedAsync<TResult>(
        Func<ExamState, TResult> query, ExamStoreScope scope, CancellationToken cancellation) =>
        query(await ReadScopedStateAsync(scope, cancellation));

    private async Task<ExamState> ReadScopedStateAsync(ExamStoreScope scope, CancellationToken cancellation)
    {
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(TransactionLock, cancellation);

        var now = UtcNow();
        var (state, sessionRecords) = await LoadScopedAsync(db, scope, cancellation);
        if (state.Sessions.Any(session => SessionExpiry.IsExpired(session, now)))
        {
            SessionExpiry.Complete(state, now);
            TrackChanges(db, state, sessionRecords);
            await db.SaveChangesAsync(cancellation);
        }
        await transaction.CommitAsync(cancellation);
        return state;
    }

    public async Task<TResult> WriteScopedAsync<TResult>(
        Func<ExamState, DateTimeOffset, TResult> change, ExamStoreScope scope, CancellationToken cancellation)
    {
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(TransactionLock, cancellation);

        var now = UtcNow();
        var (state, sessionRecords) = await LoadScopedAsync(db, scope, cancellation);
        SessionExpiry.Complete(state, now);
        var result = change(state, now);
        TrackChanges(db, state, sessionRecords);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return result;
    }

    private DateTimeOffset UtcNow()
    {
        // PostgreSQL timestamps have microsecond precision; match it before returning new values.
        var ticks = clock.GetUtcNow().UtcTicks;
        return new DateTimeOffset(ticks - ticks % 10, TimeSpan.Zero);
    }

    private static (ExamState State, Dictionary<string, SessionRecord> Records) Load(ExamDbContext db, string? courseCatalogInstructorId = null)
    {
        var sessions = SessionDetails(db.Sessions).ToDictionary(session => session.Id);
        var state = new ExamState
        {
            Users = db.Users.OrderBy(user => user.Id).ToList(),
            Groups = db.StudentGroups.Include(group => group.Members).OrderBy(group => group.Id).ToList(),
            Courses = courseCatalogInstructorId is null ? [] : db.Courses.Where(course => course.InstructorId == courseCatalogInstructorId)
                .Include(course => course.Topics).ToList(),
            Questions = db.Questions.OrderBy(question => question.Id).ToList(),
            Exams = db.Exams.Include(exam => exam.Assignments).OrderBy(exam => exam.Id).ToList(),
            Sessions = sessions.Values.Select(session => session.ToSession()).ToList()
        };
        return (state, sessions);
    }

    private static async Task<(ExamState State, Dictionary<string, SessionRecord> Records)> LoadScopedAsync(
        ExamDbContext db, ExamStoreScope scope, CancellationToken cancellation)
    {
        var queries = ScopeQueries(db, scope);
        var sessions = await SessionDetails(queries.Sessions).ToDictionaryAsync(session => session.Id, cancellation);
        var state = new ExamState
        {
            Users = await queries.Users.OrderBy(user => user.Id).ToListAsync(cancellation),
            Exams = await queries.Exams.OrderBy(exam => exam.Id).ToListAsync(cancellation),
            Sessions = sessions.Values.Select(session => session.ToSession()).ToList()
        };
        return (state, sessions);
    }

    private static IQueryable<SessionRecord> SessionDetails(IQueryable<SessionRecord> sessions) => sessions
        .Include(session => session.SelectedQuestions)
        .Include(session => session.Answers)
        .Include(session => session.Events)
        .AsSplitQuery()
        .OrderBy(session => session.Id);

    private static (IQueryable<ExamUser> Users, IQueryable<ExamDefinition> Exams, IQueryable<SessionRecord> Sessions)
        ScopeQueries(ExamDbContext db, ExamStoreScope scope)
    {
        var actorId = scope.ActorId;
        var resourceId = scope.ResourceId;
        // Keep the actor even when no target row matches. The service checks the current role
        // and enabled state before deciding whether a resource can be found.
        var actor = db.Users.Where(user => user.Id == actorId);

        switch (scope.Kind)
        {
            case ExamStoreScope.Target.StudentExam:
            {
                var sessions = db.Sessions.Where(session => session.ExamId == resourceId && session.StudentId == actorId);
                var exams = db.Exams.Where(exam => exam.Id == resourceId
                    && (exam.Published && exam.Assignments.Any(assignment => assignment.StudentId == actorId)
                        || sessions.Any(session => session.ExamId == exam.Id)));
                return (actor, exams.Include(exam => exam.Assignments.Where(assignment => assignment.StudentId == actorId)), sessions);
            }
            case ExamStoreScope.Target.StudentSession:
            {
                var sessions = db.Sessions.Where(session => session.Id == resourceId && session.StudentId == actorId);
                var exams = db.Exams.Where(exam => sessions.Any(session => session.ExamId == exam.Id));
                return (actor, exams, sessions);
            }
            case ExamStoreScope.Target.StudentResults:
            {
                var sessions = db.Sessions.Where(session => session.StudentId == actorId);
                var exams = db.Exams.Where(exam => sessions.Any(session => session.ExamId == exam.Id));
                return (actor, exams, sessions);
            }
            case ExamStoreScope.Target.InstructorReport:
            {
                var exams = db.Exams.Where(exam => exam.Id == resourceId && exam.InstructorId == actorId);
                var sessions = db.Sessions.Where(session => exams.Any(exam => exam.Id == session.ExamId));
                var users = db.Users.Where(user => user.Id == actorId || sessions.Any(session => session.StudentId == user.Id));
                return (users, exams, sessions);
            }
            case ExamStoreScope.Target.InstructorSession:
            {
                var ownedExams = db.Exams.Where(exam => exam.InstructorId == actorId);
                var sessions = db.Sessions.Where(session => session.Id == resourceId
                    && ownedExams.Any(exam => exam.Id == session.ExamId));
                var exams = ownedExams.Where(exam => sessions.Any(session => session.ExamId == exam.Id));
                return (actor, exams, sessions);
            }
            default:
                throw new ArgumentOutOfRangeException(nameof(scope));
        }
    }

    private static void TrackChanges(ExamDbContext db, ExamState state, Dictionary<string, SessionRecord> records)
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
