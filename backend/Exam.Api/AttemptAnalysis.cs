namespace Exam.Api;

internal sealed record SelectionStep(
    int Position, string Topic, string TargetDifficulty, string SelectedDifficulty, bool? Correct);

internal sealed record RiskFactor(string Type, int Count, int Weight);

// Only the instructor's full report includes individual answers and event counts.
internal sealed class AttemptAnalysis(ExamDefinition exam)
{
    private readonly Dictionary<string, Question>? adaptivePool = exam.Mode == "adaptive"
        ? exam.QuestionPool.ToDictionary(question => question.Id)
        : null;

    public AttemptReport Describe(ExamSession session, string studentName)
    {
        var factors = session.Events.GroupBy(item => item.Type)
            .Select(group => new RiskFactor(group.Key, group.Count(), Weight(group.Key)))
            .ToArray();
        var riskScore = Math.Min(100, factors.Sum(factor => factor.Count * factor.Weight));
        return new AttemptReport(
            session.Id, studentName, session.Status,
            session.CountsTowardGrade ? ExamService.CalculateResult(session, exam).Score : null,
            riskScore, session.ReviewStatus, session.Events.ToArray(), SelectionSteps(session), factors,
            session.ReviewOutcome, session.ReviewReason, session.ReviewedAt);
    }

    private SelectionStep[] SelectionSteps(ExamSession session)
    {
        if (adaptivePool is null || !session.CountsTowardGrade)
        {
            return [];
        }

        // Use the frozen exam and the actual sequence, including an unanswered final question.
        var answers = session.Answers.ToDictionary(answer => answer.QuestionId);
        var steps = new SelectionStep[session.SelectedQuestionIds.Count];
        var target = ExamService.TargetLevel(null, false);
        for (var index = 0; index < steps.Length; index++)
        {
            var question = adaptivePool[session.SelectedQuestionIds[index]];
            var correct = answers.GetValueOrDefault(question.Id)?.Correct;
            var level = target switch { 0 => "easy", 1 => "medium", 2 => "hard", _ => throw new InvalidOperationException() };
            steps[index] = new SelectionStep(index + 1, question.Topic, level, question.Difficulty, correct);
            if (correct.HasValue)
            {
                target = ExamService.TargetLevel(question, correct.Value);
            }
        }
        return steps;
    }

    private static int Weight(string type) => type switch
    {
        "tab_hidden" => 5,
        "fullscreen_exit" => 10,
        "parallel_login" => 15,
        _ => 0
    };
}
