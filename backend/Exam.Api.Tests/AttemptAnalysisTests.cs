namespace Exam.Api.Tests;

public sealed class AttemptAnalysisTests
{
    [Fact]
    public void ExpiredAttemptExplainsActualSelectionOrderFallbackAndUnansweredQuestion()
    {
        var exam = ReportFixture.Exam(3, "adaptive");
        var snapshot = exam with
        {
            TopicQuotas = [new("Diziler", 2), new("Ağaçlar", 1)],
            QuestionPool =
            [
                exam.QuestionPool[2] with { Topic = "Diziler", Difficulty = "hard" },
                exam.QuestionPool[0] with { Topic = "Diziler", Difficulty = "medium" },
                exam.QuestionPool[1] with { Topic = "Ağaçlar", Difficulty = "easy" }
            ]
        };
        var attempt = ReportFixture.Attempt("expired", [true, false]);
        attempt.Status = "expired";
        attempt.SelectedQuestionIds.AddRange(["q1", "q2", "q3"]);

        var report = ReportFixture.Report(snapshot, [attempt]);

        Assert.Collection(Assert.Single(report.Attempts).SelectionSteps,
            step => Assert.Equal(new SelectionStep(1, "Diziler", "medium", "medium", true), step),
            step => Assert.Equal(new SelectionStep(2, "Ağaçlar", "hard", "easy", false), step),
            step => Assert.Equal(new SelectionStep(3, "Diziler", "easy", "hard", null), step));
    }

    [Theory]
    [InlineData("fixed", true)]
    [InlineData("adaptive", false)]
    public void FixedOrActiveAttemptsHaveNoSelectionDetails(string mode, bool completed)
    {
        var attempt = ReportFixture.Attempt("attempt", [true], completed: completed);
        attempt.SelectedQuestionIds.Add("q1");

        var report = ReportFixture.Report(ReportFixture.Exam(1, mode), [attempt]);

        Assert.Empty(Assert.Single(report.Attempts).SelectionSteps);
    }

    [Fact]
    public void BreakdownPreservesTechnicalEventsAndCountsBeforeRiskCap()
    {
        var attempt = ReportFixture.Attempt("events", [false],
            ["tab_hidden", "connection_restored", "tab_hidden", .. Enumerable.Repeat("fullscreen_exit", 10)]);

        var report = Assert.Single(ReportFixture.Report(ReportFixture.Exam(1), [attempt]).Attempts);

        Assert.Collection(report.RiskFactors,
            factor => Assert.Equal(new RiskFactor("tab_hidden", 2, 5), factor),
            factor => Assert.Equal(new RiskFactor("connection_restored", 1, 0), factor),
            factor => Assert.Equal(new RiskFactor("fullscreen_exit", 10, 10), factor));
        Assert.Equal(100, report.RiskScore);
        Assert.Equal(0d, report.Score);
    }
}
