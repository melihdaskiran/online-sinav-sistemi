namespace Exam.Api;

internal interface IExamStore
{
    TResult Read<TResult>(Func<ExamState, TResult> query);
    TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change, string? courseCatalogInstructorId = null,
        string? rosterInstructorId = null);
    Task<TResult> ReadScopedAsync<TResult>(Func<ExamState, TResult> query, ExamStoreScope scope, CancellationToken cancellation);
    Task<TResult> WriteScopedAsync<TResult>(Func<ExamState, DateTimeOffset, TResult> change, ExamStoreScope scope, CancellationToken cancellation);
}

internal sealed class ExamStoreScope
{
    internal enum Target
    {
        StudentExam,
        StudentExamList,
        StudentSession,
        StudentEvent,
        StudentResults,
        InstructorReport,
        InstructorReportSummary,
        InstructorSession
    }

    private ExamStoreScope(Target kind, string actorId, string? resourceId = null, string? loginId = null)
    {
        Kind = kind;
        ActorId = actorId;
        ResourceId = resourceId;
        LoginId = loginId;
    }

    internal Target Kind { get; }
    internal string ActorId { get; }
    internal string? ResourceId { get; }
    internal string? LoginId { get; }

    public static ExamStoreScope ForStudentExam(string studentId, string examId) =>
        new(Target.StudentExam, studentId, examId);

    public static ExamStoreScope ForStudentExamList(string studentId) =>
        new(Target.StudentExamList, studentId);

    public static ExamStoreScope ForStudentSession(string studentId, string sessionId) =>
        new(Target.StudentSession, studentId, sessionId);

    public static ExamStoreScope ForStudentEvent(string studentId, string sessionId) =>
        new(Target.StudentEvent, studentId, sessionId);

    public static ExamStoreScope ForStudentResults(string studentId) =>
        new(Target.StudentResults, studentId);

    public static ExamStoreScope ForInstructorReport(string instructorId, string examId, string loginId) =>
        new(Target.InstructorReport, instructorId, examId, loginId);

    public static ExamStoreScope ForInstructorReportSummary(string instructorId, string examId) =>
        new(Target.InstructorReportSummary, instructorId, examId);

    public static ExamStoreScope ForInstructorSession(string instructorId, string sessionId, string? loginId = null) =>
        new(Target.InstructorSession, instructorId, sessionId, loginId);
}

internal static class SessionExpiry
{
    public static bool IsExpired(ExamSession session, DateTimeOffset now) =>
        session.Status == "active" && now >= session.Deadline;

    public static void Complete(ExamState state, DateTimeOffset now)
    {
        foreach (var session in state.Sessions.Where(session => IsExpired(session, now)))
        {
            session.Status = "expired";
            session.CompletedAt = session.Deadline;
            session.AnswerDraft = null;
        }
    }
}
