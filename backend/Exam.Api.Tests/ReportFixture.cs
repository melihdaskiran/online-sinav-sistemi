namespace Exam.Api.Tests;

internal static class ReportFixture
{
    private static readonly DateTimeOffset CompletedAt = new(2026, 12, 10, 10, 0, 0, TimeSpan.Zero);

    public static ExamDefinition Exam(int questionCount, string mode = "fixed") => new(
        "exam", "instructor", "Test sınavı", mode, 5, [new("Konu", questionCount)],
        Enumerable.Range(1, questionCount)
            .Select(index => new Question($"q{index}", "instructor", $"Soru {index}", "Konu", "medium", ["A", "B"], 0))
            .ToArray());

    public static ExamSession Attempt(string id, bool[] answers, string[]? events = null, bool completed = true) => new()
    {
        Id = id,
        ExamId = "exam",
        StudentId = $"student-{id}",
        Deadline = CompletedAt.AddMinutes(2),
        Status = completed ? "submitted" : "active",
        CompletedAt = completed ? CompletedAt : null,
        Answers = answers.Select((correct, index) =>
            new StudentAnswer($"q{index + 1}", correct ? 0 : 1, $"answer-{index}", correct, 2)).ToList(),
        Events = (events ?? []).Select((type, index) =>
            new SecurityEvent($"event-{index}", type, CompletedAt.AddSeconds(index - (events?.Length ?? 0)))).ToList()
    };

    public static ExamReportView Report(ExamDefinition exam, ExamSession[] attempts) => ExamStatistics.Create(
        exam, attempts, attempts.Select(attempt => new ExamUser(
            attempt.StudentId, $"{attempt.StudentId}@exam-test.invalid", attempt.StudentId, ExamRoles.Student, "unused")).ToList());
}
