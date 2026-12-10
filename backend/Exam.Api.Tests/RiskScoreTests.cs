using Xunit.Abstractions;

namespace Exam.Api.Tests;

public sealed class RiskScoreTests(ITestOutputHelper output)
{
    private const string Hidden = "tab_hidden";
    private const string FullscreenExit = "fullscreen_exit";
    private const string Reconnected = "connection_restored";
    private const string ParallelLogin = "parallel_login";

    private sealed record Scenario(string Name, bool ExpectedReview, int ExpectedScore, string[] Events);

    [Theory]
    [InlineData(Hidden, 5)]
    [InlineData(FullscreenExit, 10)]
    [InlineData(Reconnected, 0)]
    [InlineData(ParallelLogin, 15)]
    public void ReportAppliesDocumentedEventWeight(string type, int expected) =>
        Assert.Equal(expected, ReportFixture.Report(ReportFixture.Exam(1), [ReportFixture.Attempt("event", [true], [type])])
            .Attempts.Single().RiskScore);

    [Fact]
    public void RiskCapsAtOneHundredAndDoesNotChangeGrade()
    {
        var report = ReportFixture.Report(ReportFixture.Exam(2),
        [
            ReportFixture.Attempt("without-events", [true, false]),
            ReportFixture.Attempt("many-events", [true, false], Enumerable.Repeat(FullscreenExit, 11).ToArray())
        ]);

        Assert.Collection(report.Attempts,
            attempt => { Assert.Equal(0, attempt.RiskScore); Assert.Equal(50d, attempt.Score); },
            attempt => { Assert.Equal(100, attempt.RiskScore); Assert.Equal(50d, attempt.Score); });
    }

    [Fact]
    public void SyntheticScenariosMeasureThresholdAndWeightSensitivity()
    {
        // The scenario descriptions assign the expected review label before the score is measured.
        // Several normal actions deliberately share event types with review scenarios.
        Scenario[] scenarios =
        [
            new("Sakin oturum", false, 0, []),
            new("Bağlantının iki kez geri gelmesi", false, 0, [Reconnected, Reconnected]),
            new("Erişilebilirlik aracıyla tekrarlanan odak değişimi", false, 20, [Hidden, Hidden, Hidden, Hidden]),
            new("İşletim sistemi bildirimleriyle tam ekrandan çıkış", false, 20, [FullscreenExit, FullscreenExit]),
            new("Zayıf ağda sayfaya geri dönme", false, 5, [Reconnected, Hidden, Reconnected, Reconnected]),
            new("Öğrencinin kendi cihazları arasında geçişi", false, 15, [ParallelLogin]),
            new("Deneyde yinelenen harici sekme kullanımı", true, 30, Enumerable.Repeat(Hidden, 6).ToArray()),
            new("Deneyde yinelenen tam ekran dışı etkinlik", true, 30, [FullscreenExit, FullscreenExit, FullscreenExit]),
            new("Deneyde ikinci aktif oturum ve sekme değişimi", true, 20, [ParallelLogin, Hidden]),
            new("Deneyde birden çok sinyalin birleşimi", true, 55,
                [ParallelLogin, FullscreenExit, FullscreenExit, FullscreenExit, Hidden, Hidden])
        ];
        var attempts = scenarios.Select((scenario, index) => ReportFixture.Attempt($"scenario-{index}", [true], scenario.Events)).ToArray();
        var results = ReportFixture.Report(ReportFixture.Exam(1), attempts).Attempts;

        for (var index = 0; index < scenarios.Length; index++)
        {
            Assert.Equal(scenarios[index].ExpectedScore, results[index].RiskScore);
            output.WriteLine($"{scenarios[index].Name}: {results[index].RiskScore}/100");
        }

        var scores = scenarios.Zip(results, (scenario, result) => (Scenario: scenario, Score: result.RiskScore)).ToArray();
        var benignCount = scores.Count(item => !item.Scenario.ExpectedReview);
        var reviewCount = scores.Length - benignCount;
        (int FalseAlerts, int MatchedReviewCases) Measure(int threshold, int hiddenWeight = 5)
        {
            // These fixtures are below the 100-point cap, so a weight change can be modeled from the measured score.
            var flagged = scores.Where(item => item.Score + (hiddenWeight - 5) * item.Scenario.Events.Count(type => type == Hidden) >= threshold).ToArray();
            var falseAlerts = flagged.Count(item => !item.Scenario.ExpectedReview);
            var matchedReviewCases = flagged.Length - falseAlerts;
            output.WriteLine($"Eşik ≥{threshold}, sekme ağırlığı {hiddenWeight}: yanlış uyarı {falseAlerts}/{benignCount}, beklenen inceleme {matchedReviewCases}/{reviewCount}");
            return (falseAlerts, matchedReviewCases);
        }

        Assert.Equal((3, 4), Measure(15));
        Assert.Equal((0, 3), Measure(25));
        Assert.Equal((0, 1), Measure(40));
        Assert.Equal((0, 2), Measure(25, hiddenWeight: 3));
    }
}
