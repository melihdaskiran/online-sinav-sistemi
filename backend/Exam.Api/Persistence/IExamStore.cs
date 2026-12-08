namespace Exam.Api;

internal interface IExamStore
{
    TResult Read<TResult>(Func<ExamState, TResult> query);
    TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change);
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
        }
    }
}
