namespace Exam.Api;

internal static class ExamStatistics
{
    public static ExamReportView Create(ExamDefinition exam, ExamSession[] sessions, List<ExamUser> users)
    {
        var summary = CreateSummary(exam, sessions);
        var names = users.ToDictionary(user => user.Id, user => user.Name);
        var analysis = new AttemptAnalysis(exam);
        var attempts = sessions.Select(session => analysis.Describe(session, names[session.StudentId])).ToArray();
        return new ExamReportView(summary.AttemptCount, summary.CompletedCount, summary.Mean, summary.Median, summary.StdDev,
            summary.Distribution, summary.Questions, attempts, summary.ResultsPublishedAt, summary.AssignedCount, summary.Mode);
    }

    public static ExamReportSummaryView CreateSummary(ExamDefinition exam, ExamSession[] sessions)
    {
        var completed = sessions.Where(session => session.CountsTowardGrade).ToArray();
        var scores = completed.Select(session => ExamService.CalculateResult(session, exam).Score).Order().ToArray();
        double? mean = scores.Length == 0 ? null : scores.Average();
        double? deviation = mean.HasValue
            ? Math.Sqrt(scores.Average(score => Math.Pow(score - mean.Value, 2)))
            : null;
        var answersByQuestion = completed.SelectMany(session => session.Answers).ToLookup(answer => answer.QuestionId);

        var comparable = exam.Mode == "fixed" && exam.QuestionCount > 1
            ? completed.Where(session => session.Answers.Count == exam.QuestionCount)
                .Select(session => new CompleteAttempt(session.Answers.ToDictionary(answer => answer.QuestionId, answer => answer.Correct),
                    session.Answers.Count(answer => answer.Correct))).ToArray()
            : null;
        var questions = exam.QuestionPool.Select(question =>
        {
            var answers = answersByQuestion[question.Id].ToArray();
            var (discrimination, sampleSize) = CorrectedItemTotal(question.Id, comparable);
            double? correctRate = answers.Length == 0 ? null :
                Math.Round((double)answers.Count(answer => answer.Correct) / answers.Length, 4);
            return new QuestionReport(
                question.Id,
                question.Prompt,
                answers.Length,
                correctRate,
                answers.Length == 0 ? null : Math.Round(answers.Average(answer => answer.Seconds), 1),
                discrimination, sampleSize,
                QuestionQuality.Assess(exam.Mode, discrimination, sampleSize, answers.Length, correctRate));
        }).ToArray();

        var distribution = new[]
        {
            new DistributionBucket("0–<20", scores.Count(score => score < 20)),
            new DistributionBucket("20–<40", scores.Count(score => score >= 20 && score < 40)),
            new DistributionBucket("40–<60", scores.Count(score => score >= 40 && score < 60)),
            new DistributionBucket("60–<80", scores.Count(score => score >= 60 && score < 80)),
            new DistributionBucket("80–100", scores.Count(score => score >= 80))
        };

        return new ExamReportSummaryView(sessions.Length, completed.Length, Round(mean), Round(Median(scores)),
            Round(deviation), distribution, questions, exam.ResultsPublishedAt, exam.Assignments.Count, exam.Mode);
    }

    private sealed record CompleteAttempt(Dictionary<string, bool> CorrectByQuestion, int CorrectCount);

    private static (double? Coefficient, int? SampleSize) CorrectedItemTotal(string questionId, CompleteAttempt[]? attempts)
    {
        if (attempts is null)
        {
            return (null, null);
        }

        var pairs = attempts.Where(attempt => attempt.CorrectByQuestion.ContainsKey(questionId))
            .Select(attempt =>
            {
                var item = attempt.CorrectByQuestion[questionId] ? 1 : 0;
                return (Item: item, OtherScore: attempt.CorrectCount - item);
            }).ToArray();
        if (pairs.Length < QuestionQuality.MinimumSample)
        {
            return (null, pairs.Length);
        }

        var itemMean = pairs.Average(pair => pair.Item);
        var restMean = pairs.Average(pair => pair.OtherScore);
        double covariance = 0, itemVariance = 0, restVariance = 0;
        foreach (var pair in pairs)
        {
            var item = pair.Item - itemMean;
            var rest = pair.OtherScore - restMean;
            covariance += item * rest;
            itemVariance += item * item;
            restVariance += rest * rest;
        }
        var denominator = Math.Sqrt(itemVariance * restVariance);
        return (denominator > 0 ? Math.Round(covariance / denominator, 3) : null, pairs.Length);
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
}
