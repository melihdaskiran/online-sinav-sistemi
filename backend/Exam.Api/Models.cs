using System.Text.Json.Serialization;

namespace Exam.Api;

internal static class ExamRoles
{
    public const string Admin = "admin";
    public const string Instructor = "instructor";
    public const string Student = "student";
}

internal sealed class ExamState
{
    public List<ExamUser> Users { get; init; } = [];
    public List<Question> Questions { get; init; } = [];
    public List<ExamDefinition> Exams { get; init; } = [];
    public List<ExamSession> Sessions { get; init; } = [];
    public List<StudentGroup> Groups { get; init; } = [];
    public List<Course> Courses { get; init; } = [];
}

internal sealed record ExamUser(
    string Id,
    string Email,
    string Name,
    string Role,
    string PasswordHash)
{
    public bool Disabled { get; set; }
}

internal sealed record Question(
    string Id,
    string InstructorId,
    string Prompt,
    string Topic,
    string Difficulty,
    string[] Options,
    int CorrectIndex)
{
    public string? TopicId { get; set; }
    public bool Archived { get; set; }
}

internal sealed record TopicQuota(string Topic, int Count, string? TopicId = null);

internal sealed record ExamDefinition(
    string Id,
    string InstructorId,
    string Title,
    string Mode,
    int DurationMinutes,
    TopicQuota[] TopicQuotas,
    Question[] QuestionPool)
{
    public bool Published { get; set; }
    public DateTimeOffset? OpensAt { get; set; }
    public DateTimeOffset? ClosesAt { get; set; }
    public DateTimeOffset? ResultsPublishedAt { get; set; }
    public List<ExamAssignment> Assignments { get; init; } = [];
    public int QuestionCount => TopicQuotas.Sum(quota => quota.Count);
}

internal sealed record ExamAssignment(string ExamId, string StudentId);

internal sealed class ExamSession
{
    public required string Id { get; init; }
    public required string ExamId { get; init; }
    public required string StudentId { get; init; }
    public required DateTimeOffset Deadline { get; init; }
    public string Status { get; set; } = "active";
    public DateTimeOffset? CompletedAt { get; set; }
    public bool CountsTowardGrade => CompletedAt.HasValue && Status is ("submitted" or "expired");
    public DateTimeOffset QuestionOpenedAt { get; set; }
    public AnswerDraft? AnswerDraft { get; set; }
    public List<string> SelectedQuestionIds { get; init; } = [];
    public List<StudentAnswer> Answers { get; init; } = [];
    public List<SecurityEvent> Events { get; init; } = [];
    public string ReviewStatus { get; set; } = "pending";
    public string? ReviewOutcome { get; set; }
    public string? ReviewReason { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
}

internal sealed record AnswerDraft(string QuestionId, int OptionIndex, int Version);

internal sealed record StudentAnswer(
    string QuestionId,
    int OptionIndex,
    string RequestId,
    bool Correct,
    double Seconds);

internal sealed record SecurityEvent(string Id, string Type, DateTimeOffset At);

internal sealed record UserView(string Id, string Email, string Name, string Role, bool Disabled);

internal sealed record QuestionView(
    string Id,
    string Prompt,
    string Topic,
    string Difficulty,
    string[] Options,
    int CorrectIndex,
    string? TopicId = null,
    bool Archived = false);

internal sealed record CurrentQuestionView(string Id, string Prompt, string Topic, string[] Options);

internal sealed record ExamView(
    string Id,
    string Title,
    string Mode,
    int DurationMinutes,
    int QuestionCount,
    TopicQuota[] TopicQuotas,
    bool Published,
    DateTimeOffset? OpensAt,
    DateTimeOffset? ClosesAt,
    DateTimeOffset? ResultsPublishedAt,
    string[] StudentEmails,
    bool HasAttempts,
    string Availability);

internal sealed record SessionView(
    string Id,
    string ExamId,
    string Title,
    string Mode,
    string Status,
    DateTimeOffset Deadline,
    int AnsweredCount,
    int QuestionCount,
    CurrentQuestionView? CurrentQuestion,
    ResultView? Result,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AnswerDraft? AnswerDraft = null);

internal sealed record ResultView(double Score, int CorrectCount, int QuestionCount);

internal sealed record StudentResultView(
    string SessionId,
    string ExamId,
    string Title,
    string Mode,
    double? Score,
    int? CorrectCount,
    int QuestionCount,
    DateTimeOffset CompletedAt,
    DateTimeOffset? ResultsPublishedAt,
    StudentTopicResult[]? Topics);

internal sealed record StudentTopicResult(
    string Topic, string? TopicId, int QuestionCount, int AnsweredCount, int CorrectCount);

internal record ExamReportSummaryView(
    int AttemptCount,
    int CompletedCount,
    double? Mean,
    double? Median,
    double? StdDev,
    DistributionBucket[] Distribution,
    QuestionReport[] Questions,
    DateTimeOffset? ResultsPublishedAt,
    int AssignedCount,
    string Mode)
{
    public int? AbsentCount => AssignedCount == 0 ? null : AssignedCount - AttemptCount;
    public double? ParticipationRate => AssignedCount == 0 ? null : Math.Round((double)AttemptCount / AssignedCount, 4);
}

internal sealed record ExamReportView(
    int AttemptCount,
    int CompletedCount,
    double? Mean,
    double? Median,
    double? StdDev,
    DistributionBucket[] Distribution,
    QuestionReport[] Questions,
    AttemptReport[] Attempts,
    DateTimeOffset? ResultsPublishedAt,
    int AssignedCount,
    string Mode)
    : ExamReportSummaryView(AttemptCount, CompletedCount, Mean, Median, StdDev, Distribution, Questions,
        ResultsPublishedAt, AssignedCount, Mode);

internal sealed record DistributionBucket(string Label, int Count);

internal sealed record QuestionReport(
    string Id,
    string Prompt,
    int AnsweredCount,
    double? CorrectRate,
    double? AverageSeconds,
    double? Discrimination,
    int? DiscriminationSampleSize,
    QuestionQuality Quality);

internal sealed record AttemptReport(
    string Id,
    string StudentName,
    string Status,
    double? Score,
    int RiskScore,
    string ReviewStatus,
    SecurityEvent[] Events,
    SelectionStep[] SelectionSteps,
    RiskFactor[] RiskFactors,
    string? ReviewOutcome,
    string? ReviewReason,
    DateTimeOffset? ReviewedAt);

internal sealed record LoginRequest(string? Email, string? Password);
internal sealed record CreateQuestionRequest(
    string? Prompt, string? Topic, string? Difficulty, string?[]? Options, int? CorrectIndex, string? TopicId = null);
internal sealed record CreateExamRequest(
    string? Title, string? Mode, int? DurationMinutes, TopicQuotaRequest?[]? TopicQuotas, bool Published,
    DateTimeOffset? OpensAt, DateTimeOffset? ClosesAt, string?[]? StudentEmails, string?[]? GroupIds);
internal sealed record ExamAccessRequest(DateTimeOffset? OpensAt, DateTimeOffset? ClosesAt, string?[]? StudentEmails, string?[]? GroupIds);
internal sealed record PublicationRequest(bool? Published);
internal sealed record SaveAnswerDraftRequest(string? QuestionId, int? OptionIndex, int? ExpectedVersion);
internal sealed record SaveAnswerRequest(string? QuestionId, int? OptionIndex, string? RequestId, int? ExpectedVersion = null);
internal sealed record RecordEventRequest(string? EventId, string? Type);
internal sealed record ReviewRequest(string? Status, string? Outcome = null, string? Reason = null,
    string? ExpectedStatus = null, DateTimeOffset? ExpectedReviewedAt = null);

internal sealed record CreateUserRequest(string? Email, string? Name, string? Role, string? Password);
internal sealed record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);
internal sealed record LoginSession(string Id, string UserId, DateTimeOffset ExpiresAt);
