namespace Exam.Api.Tests;

public sealed class ExamStatisticsTests
{
    [Fact]
    public void CancelledAttemptCountsAsParticipationWithoutContributingToGrades()
    {
        var cancelled = ReportFixture.Attempt("cancelled", [false], ["tab_hidden"]);
        cancelled.Status = "cancelled";
        cancelled.SelectedQuestionIds.Add("q1");
        var submitted = ReportFixture.Attempt("submitted", [true]);

        var report = ReportFixture.Report(ReportFixture.Exam(1, "adaptive"), [cancelled, submitted]);

        Assert.Equal(2, report.AttemptCount);
        Assert.Equal(1, report.CompletedCount);
        Assert.Equal(100d, report.Mean);
        Assert.Equal(1, Assert.Single(report.Questions).AnsweredCount);
        Assert.Equal(1d, Assert.Single(report.Questions).CorrectRate);
        var excluded = Assert.Single(report.Attempts, attempt => attempt.Status == "cancelled");
        Assert.Null(excluded.Score);
        Assert.Equal(5, excluded.RiskScore);
        Assert.Empty(excluded.SelectionSteps);
    }

    [Fact]
    public void CorrectedItemTotalMatchesKnownFixedExamResponseMatrix()
    {
        bool[][] patterns = [[true, true, true], [true, true, false], [false, false, true], [false, false, false]];
        var completeAttempts = patterns.SelectMany((pattern, patternIndex) => Enumerable.Range(0, 5)
            .Select(index => ReportFixture.Attempt($"{patternIndex}-{index}", pattern))).ToArray();
        ExamSession[] attempts =
        [
            .. completeAttempts,
            ReportFixture.Attempt("incomplete", [true]),
            ReportFixture.Attempt("active", [true, true, true], completed: false)
        ];

        var report = ReportFixture.Report(ReportFixture.Exam(3), attempts);

        Assert.Equal(22, report.AttemptCount);
        Assert.Equal(21, report.CompletedCount);
        Assert.Equal([21, 20, 20], report.Questions.Select(question => question.AnsweredCount).ToArray());
        Assert.All(report.Questions, question => Assert.Equal(20, question.DiscriminationSampleSize));
        // The first pair agrees, with one unrelated item adding variance to the rest score.
        Assert.Equal(0.707, report.Questions[0].Discrimination);
        Assert.Equal(0.707, report.Questions[1].Discrimination);
        Assert.Equal(0, report.Questions[2].Discrimination);
    }

    [Theory]
    [InlineData("fixed", 19, 19)]
    [InlineData("fixed", 20, 20)]
    [InlineData("adaptive", 20, null)]
    public void DiscriminationRequiresComparableAttemptsAndVariance(string mode, int count, int? expectedSample)
    {
        var attempts = Enumerable.Range(0, count)
            .Select(index => ReportFixture.Attempt(index.ToString(), [true, true])).ToArray();

        var report = ReportFixture.Report(ReportFixture.Exam(2, mode), attempts);

        Assert.All(report.Questions, question =>
        {
            Assert.Equal(expectedSample, question.DiscriminationSampleSize);
            Assert.Null(question.Discrimination);
        });
    }
}
