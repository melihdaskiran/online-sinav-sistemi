namespace Exam.Api;

internal static class ExamStatistics
{
    public static ExamReportView Create(ExamDefinition exam, ExamSession[] sessions, List<ExamUser> users)
    {
        var completed = sessions.Where(session => session.CompletedAt.HasValue).ToArray();
        var scores = completed.Select(session => ExamService.CalculateResult(session, exam).Score).Order().ToArray();
        double? mean = scores.Length == 0 ? null : scores.Average();
        double? deviation = mean.HasValue
            ? Math.Sqrt(scores.Average(score => Math.Pow(score - mean.Value, 2)))
            : null;
        var answersByQuestion = completed.SelectMany(session => session.Answers).ToLookup(answer => answer.QuestionId);

        var questions = exam.QuestionPool.Select(question =>
        {
            var answers = answersByQuestion[question.Id].ToArray();
            return new QuestionReport(
                question.Id,
                question.Prompt,
                answers.Length,
                answers.Length == 0 ? null : Math.Round((double)answers.Count(answer => answer.Correct) / answers.Length, 4),
                answers.Length == 0 ? null : Math.Round(answers.Average(answer => answer.Seconds), 1));
        }).ToArray();

        var attempts = sessions.Select(session => new AttemptReport(
            session.Id,
            users.Single(user => user.Id == session.StudentId).Name,
            session.Status,
            session.CompletedAt.HasValue ? ExamService.CalculateResult(session, exam).Score : null,
            Math.Min(100, session.Events.Sum(Weight)),
            session.ReviewStatus,
            session.Events.ToArray())).ToArray();

        var distribution = new[]
        {
            new DistributionBucket("0–<20", scores.Count(score => score < 20)),
            new DistributionBucket("20–<40", scores.Count(score => score >= 20 && score < 40)),
            new DistributionBucket("40–<60", scores.Count(score => score >= 40 && score < 60)),
            new DistributionBucket("60–<80", scores.Count(score => score >= 60 && score < 80)),
            new DistributionBucket("80–100", scores.Count(score => score >= 80))
        };

        return new ExamReportView(sessions.Length, completed.Length, Round(mean), Round(Median(scores)),
            Round(deviation), distribution, questions, attempts);
    }

    private static double? Median(double[] scores)
    {
        if (scores.Length == 0)
        {
            return null;
        }
        var middle = scores.Length / 2;
        return scores.Length % 2 == 0 ? (scores[middle - 1] + scores[middle]) / 2 : scores[middle];
    }

    private static double? Round(double? value) => value.HasValue ? Math.Round(value.Value, 2) : null;

    private static int Weight(SecurityEvent item) => item.Type switch
    {
        "tab_hidden" => 5,
        "fullscreen_exit" => 10,
        _ => 0
    };
}
