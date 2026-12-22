namespace Exam.Api;

internal sealed class SessionRecord
{
    public required string Id { get; init; }
    public required string ExamId { get; init; }
    public required string StudentId { get; init; }
    public required DateTimeOffset Deadline { get; init; }
    public string Status { get; set; } = "active";
    public DateTimeOffset? CompletedAt { get; set; }
    public DateTimeOffset QuestionOpenedAt { get; set; }
    public string ReviewStatus { get; set; } = "pending";
    public string? ReviewOutcome { get; set; }
    public string? ReviewReason { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
    public string? DraftQuestionId { get; private set; }
    public int? DraftOptionIndex { get; private set; }
    public int? DraftVersion { get; private set; }
    // Written by the activity service. Keep these out of the exam snapshot and API views.
    public string? LastActivityLoginId { get; set; }
    public DateTimeOffset? LastActivityAt { get; set; }
    public List<SessionQuestionRecord> SelectedQuestions { get; init; } = [];
    public List<AnswerRecord> Answers { get; init; } = [];
    public List<EventRecord> Events { get; init; } = [];

    public ExamSession ToSession()
    {
        var selectedQuestions = SelectedQuestions.OrderBy(question => question.Position).ToArray();
        var answersByQuestion = Answers.ToDictionary(answer => answer.QuestionId);
        var answers = new List<StudentAnswer>(Answers.Count);
        foreach (var question in selectedQuestions)
        {
            if (answersByQuestion.TryGetValue(question.QuestionId, out var answer))
            {
                answers.Add(answer.ToAnswer());
            }
        }
        return new ExamSession
        {
            Id = Id,
            ExamId = ExamId,
            StudentId = StudentId,
            Deadline = Deadline,
            Status = Status,
            CompletedAt = CompletedAt,
            QuestionOpenedAt = QuestionOpenedAt,
            ReviewStatus = ReviewStatus,
            ReviewOutcome = ReviewOutcome,
            ReviewReason = ReviewReason,
            ReviewedAt = ReviewedAt,
            AnswerDraft = DraftQuestionId is { } questionId && DraftOptionIndex is { } optionIndex && DraftVersion is { } version
                ? new AnswerDraft(questionId, optionIndex, version)
                : null,
            SelectedQuestionIds = selectedQuestions.Select(question => question.QuestionId).ToList(),
            Answers = answers,
            Events = Events.OrderBy(item => item.Position).Select(item => item.ToEvent()).ToList()
        };
    }

    public void Apply(ExamSession session)
    {
        Status = session.Status;
        CompletedAt = session.CompletedAt?.ToUniversalTime();
        QuestionOpenedAt = session.QuestionOpenedAt.ToUniversalTime();
        ReviewStatus = session.ReviewStatus;
        ReviewOutcome = session.ReviewOutcome;
        ReviewReason = session.ReviewReason;
        ReviewedAt = session.ReviewedAt?.ToUniversalTime();
        DraftQuestionId = session.AnswerDraft?.QuestionId;
        DraftOptionIndex = session.AnswerDraft?.OptionIndex;
        DraftVersion = session.AnswerDraft?.Version;
        if (session.Status != "active")
        {
            LastActivityLoginId = null;
            LastActivityAt = null;
        }

        // The service only appends questions, accepted answers, and recorded events.
        var nextQuestionPosition = SelectedQuestions.Count;
        SelectedQuestions.AddRange(session.SelectedQuestionIds.Skip(nextQuestionPosition)
            .Select((questionId, index) => new SessionQuestionRecord(Id, questionId, nextQuestionPosition + index)));
        Answers.AddRange(session.Answers.Skip(Answers.Count).Select(answer =>
            new AnswerRecord(Id, answer.QuestionId, answer.OptionIndex, answer.RequestId, answer.Correct, answer.Seconds)));
        var nextEventPosition = Events.Count;
        Events.AddRange(session.Events.Skip(nextEventPosition).Select((item, index) =>
            new EventRecord(Id, item.Id, item.Type, item.At.ToUniversalTime(), nextEventPosition + index)));
    }
}

internal sealed record SessionQuestionRecord(string SessionId, string QuestionId, int Position);

internal sealed record AnswerRecord(
    string SessionId,
    string QuestionId,
    int OptionIndex,
    string RequestId,
    bool Correct,
    double Seconds)
{
    public StudentAnswer ToAnswer() => new(QuestionId, OptionIndex, RequestId, Correct, Seconds);
}

internal sealed record EventRecord(string SessionId, string Id, string Type, DateTimeOffset At, int Position)
{
    public SecurityEvent ToEvent() => new(Id, Type, At);
}
