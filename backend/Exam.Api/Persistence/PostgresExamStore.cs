using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class PostgresExamStore : IExamStore
{
    // Global operations exclude student transactions. Student operations share the global key,
    // then take a student-specific key from PostgreSQL's separate bigint advisory lock namespace.
    private const string ExamLockKey = "726201544, 1";
    internal const string TransactionLock = "SELECT pg_advisory_xact_lock(" + ExamLockKey + ")";
    private const string StudentTransactionLocks =
        "SELECT pg_advisory_xact_lock_shared(" + ExamLockKey + "); " +
        "SELECT pg_advisory_xact_lock(hashtextextended({0}, 726201544))";
    private const string StartupLock = "SELECT pg_advisory_lock(" + ExamLockKey + ")";
    private const string StartupUnlock = "SELECT pg_advisory_unlock(" + ExamLockKey + ")";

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

    public TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change, string? courseCatalogInstructorId = null,
        string? rosterInstructorId = null)
    {
        using var lease = transactionGate.Enter();
        using var db = factory.CreateDbContext();
        using var transaction = db.Database.BeginTransaction();
        db.Database.ExecuteSqlRaw(TransactionLock);

        var now = UtcNow();
        var (state, sessionRecords) = Load(db, courseCatalogInstructorId);
        if (rosterInstructorId is not null)
            state.Groups.AddRange(ClassDirectory.AsGroups(db, rosterInstructorId));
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
        var studentId = ScopedStudentId(scope);
        using var lease = await EnterScopedAsync(studentId, cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await LockScopedTransactionAsync(db, studentId, cancellation);

        var now = UtcNow();
        await RequireScopedLoginAsync(db, scope, now, cancellation);
        var (state, sessionRecords) = await LoadScopedAsync(db, scope, cancellation);
        if (state.Sessions.Any(session => SessionExpiry.IsExpired(session, now)))
        {
            SessionExpiry.Complete(state, now);
            TrackSessions(db, state, sessionRecords);
            await db.SaveChangesAsync(cancellation);
        }
        await transaction.CommitAsync(cancellation);
        return state;
    }

    public async Task<TResult> WriteScopedAsync<TResult>(
        Func<ExamState, DateTimeOffset, TResult> change, ExamStoreScope scope, CancellationToken cancellation)
    {
        var studentId = ScopedStudentId(scope);
        using var lease = await EnterScopedAsync(studentId, cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await LockScopedTransactionAsync(db, studentId, cancellation);

        var now = UtcNow();
        await RequireScopedLoginAsync(db, scope, now, cancellation);
        var (state, sessionRecords) = await LoadScopedAsync(db, scope, cancellation);
        SessionExpiry.Complete(state, now);
        var result = change(state, now);
        TrackSessions(db, state, sessionRecords);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return result;
    }

    private static string? ScopedStudentId(ExamStoreScope scope) => scope.Kind is ExamStoreScope.Target.StudentExamList or ExamStoreScope.Target.StudentExam
        or ExamStoreScope.Target.StudentSession or ExamStoreScope.Target.StudentEvent or ExamStoreScope.Target.StudentResults
        ? scope.ActorId : null;

    private static async Task RequireScopedLoginAsync(ExamDbContext db, ExamStoreScope scope, DateTimeOffset now,
        CancellationToken cancellation)
    {
        if (scope.LoginId is { } loginId && !await db.LoginSessions.AnyAsync(
            session => session.Id == loginId && session.UserId == scope.ActorId && session.ExpiresAt > now,
            cancellation))
        {
            throw new ApiError(401, "Oturum artık geçerli değil.");
        }
    }

    private Task<IDisposable> EnterScopedAsync(string? studentId, CancellationToken cancellation) =>
        studentId is null ? transactionGate.EnterAsync(cancellation) : transactionGate.EnterStudentAsync(studentId, cancellation);

    private static Task LockScopedTransactionAsync(ExamDbContext db, string? studentId, CancellationToken cancellation) =>
        studentId is null ? db.Database.ExecuteSqlRawAsync(TransactionLock, cancellation) : LockStudentTransactionAsync(db, studentId, cancellation);

    // One round trip, two ordered statements. Read the snapshot only after both locks are held.
    internal static Task LockStudentTransactionAsync(ExamDbContext db, string studentId, CancellationToken cancellation) =>
        db.Database.ExecuteSqlRawAsync(StudentTransactionLocks, new object[] { studentId }, cancellation);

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
        if (scope.Kind is ExamStoreScope.Target.StudentExam or ExamStoreScope.Target.StudentSession)
        {
            return await LoadStudentAttemptAsync(db, queries.Users, queries.Sessions, queries.Exams, cancellation);
        }
        // Only event recording and reporting need the session's security event history.
        var includeEvents = scope.Kind is ExamStoreScope.Target.StudentEvent or ExamStoreScope.Target.InstructorReport;
        var listingExams = scope.Kind == ExamStoreScope.Target.StudentExamList;
        var sessionQuery = listingExams ? queries.Sessions : SessionDetails(queries.Sessions, includeEvents);
        var sessions = await sessionQuery.ToDictionaryAsync(session => session.Id, cancellation);
        var exams = queries.Exams.AsNoTracking().OrderBy(exam => exam.Id);
        var state = new ExamState
        {
            Users = await queries.Users.AsNoTracking().OrderBy(user => user.Id).ToListAsync(cancellation),
            Exams = listingExams
                ? await StudentExamSummaries(exams, scope.ActorId).ToListAsync(cancellation)
                : await exams.ToListAsync(cancellation),
            Sessions = sessions.Values.Select(session => session.ToSession()).ToList()
        };
        return (state, sessions);
    }

    private static async Task<(ExamState State, Dictionary<string, SessionRecord> Records)> LoadStudentAttemptAsync(
        ExamDbContext db, IQueryable<ExamUser> users, IQueryable<SessionRecord> sessions,
        IQueryable<ExamDefinition> exams, CancellationToken cancellation)
    {
        // A student can have at most one attempt per exam. Keep the actor even on first start
        // and on a missing/foreign session so the service can still check the account.
        var row = await (from user in users
                         join attempt in sessions on user.Id equals attempt.StudentId into owned
                         from session in owned.DefaultIfEmpty()
                         select new { User = user, Session = session }).SingleOrDefaultAsync(cancellation);

        var state = new ExamState
        {
            Users = row is null ? [] : [row.User],
            Exams = await exams.AsNoTracking().ToListAsync(cancellation)
        };
        if (row?.Session is not { } record) return (state, []);

        // Both tables have a (SessionId, QuestionId) key. Joining on the entire key
        // keeps the unanswered question and avoids multiplying questions by answers.
        // EF tracking populates both collections on the already tracked session.
        await (from question in db.Set<SessionQuestionRecord>()
               where question.SessionId == record.Id
               join answer in db.Set<AnswerRecord>()
                   on new { question.SessionId, question.QuestionId } equals new { answer.SessionId, answer.QuestionId } into matches
               from answer in matches.DefaultIfEmpty()
               select new { Question = question, Answer = answer }).LoadAsync(cancellation);
        state.Sessions.Add(record.ToSession());
        return (state, new Dictionary<string, SessionRecord> { [record.Id] = record });
    }

    private static IQueryable<ExamDefinition> StudentExamSummaries(IQueryable<ExamDefinition> exams, string studentId) =>
        exams.Select(exam => new ExamDefinition(exam.Id, exam.InstructorId, exam.Title, exam.Mode, exam.DurationMinutes,
            exam.TopicQuotas, Array.Empty<Question>())
        {
            Published = exam.Published,
            OpensAt = exam.OpensAt,
            ClosesAt = exam.ClosesAt,
            ResultsPublishedAt = exam.ResultsPublishedAt,
            Assignments = exam.Assignments.Where(assignment => assignment.StudentId == studentId).ToList()
        });

    private static IQueryable<SessionRecord> SessionDetails(IQueryable<SessionRecord> sessions, bool includeEvents = true)
    {
        IQueryable<SessionRecord> details = sessions.Include(session => session.SelectedQuestions).Include(session => session.Answers);
        return (includeEvents ? details.Include(session => session.Events) : details)
            .AsSplitQuery()
            .OrderBy(session => session.Id);
    }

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
            case ExamStoreScope.Target.StudentExamList:
            {
                var sessions = db.Sessions.Where(session => session.StudentId == actorId);
                var exams = db.Exams.Where(exam => (exam.Published && exam.Assignments.Any(assignment => assignment.StudentId == actorId))
                    || sessions.Any(session => session.ExamId == exam.Id));
                return (actor, exams, sessions);
            }
            case ExamStoreScope.Target.StudentSession:
            case ExamStoreScope.Target.StudentEvent:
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
            case ExamStoreScope.Target.InstructorReportSummary:
            {
                var exams = db.Exams.Where(exam => exam.Id == resourceId && exam.InstructorId == actorId);
                var sessions = db.Sessions.Where(session => exams.Any(exam => exam.Id == session.ExamId));
                var users = scope.Kind == ExamStoreScope.Target.InstructorReport
                    ? db.Users.Where(user => user.Id == actorId || sessions.Any(session => session.StudentId == user.Id))
                    : actor;
                return (users, exams.Include(exam => exam.Assignments).AsSplitQuery(), sessions);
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
        TrackSessions(db, state, records);
    }

    private static void TrackSessions(ExamDbContext db, ExamState state, Dictionary<string, SessionRecord> records)
    {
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
