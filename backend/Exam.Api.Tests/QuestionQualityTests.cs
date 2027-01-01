using System.Text;

namespace Exam.Api.Tests;

public sealed class QuestionQualityTests
{
    [Theory]
    [InlineData(-1, "negative")]
    [InlineData(-0.001, "negative")]
    [InlineData(0, "weak")]
    [InlineData(0.199, "weak")]
    [InlineData(0.20, "fair")]
    [InlineData(0.299, "fair")]
    [InlineData(0.30, "good")]
    [InlineData(0.399, "good")]
    [InlineData(0.40, "strong")]
    [InlineData(1, "strong")]
    public void UsesReportedCorrectedCorrelation(double coefficient, string code)
    {
        var assessment = QuestionQuality.Assess("fixed", coefficient, 20, 20, 0.5);
        Assert.Equal(code, assessment.Code);
        Assert.False(string.IsNullOrWhiteSpace(assessment.Guidance));
        Assert.Null(assessment.DifficultyNote);
    }

    [Theory]
    [InlineData("adaptive", 2, 25, "adaptive", false)]
    [InlineData("fixed", 1, 0, "single", false)]
    [InlineData("fixed", 2, 0, "insufficient", false)]
    [InlineData("fixed", 2, 19, "insufficient", false)]
    [InlineData("fixed", 2, 20, "no_variance", true)]
    public void ExplainsWhenCorrelationIsUnavailable(string mode, int count, int size, string code, bool hasNote)
    {
        var attempts = Enumerable.Range(0, size)
            .Select(i => ReportFixture.Attempt(i.ToString(), [true, true])).ToArray();
        var report = ReportFixture.Report(ReportFixture.Exam(count, mode), attempts);
        Assert.All(report.Questions, item =>
        {
            Assert.Null(item.Discrimination);
            Assert.Equal(code, item.Quality.Code);
            Assert.Equal(hasNote, item.Quality.DifficultyNote != null);
        });
    }

    [Fact]
    public void DistinguishesAttemptAndResponseSampleSizes()
    {
        var attempts = Enumerable.Range(0, 20)
            .Select(i => ReportFixture.Attempt(i.ToString(), [i < 2])).ToArray();
        var report = ReportFixture.Report(ReportFixture.Exam(2), attempts);
        Assert.Equal("insufficient", report.Questions[0].Quality.Code);
        Assert.Equal(0, report.Questions[0].DiscriminationSampleSize);
        Assert.NotNull(report.Questions[0].Quality.DifficultyNote);
        Assert.Null(report.Questions[1].Quality.DifficultyNote);
        Assert.Null(QuestionQuality.Assess("fixed", 0.3, 20, 20, 0.89).DifficultyNote);
        Assert.NotNull(QuestionQuality.Assess("fixed", 0.3, 20, 20, 0.9).DifficultyNote);
    }

    [Fact]
    public void OpposingResponsesFlagQuestionsInBothReportsAndCsvWithoutChangingGrades()
    {
        var exam = ReportFixture.Exam(2);
        var attempts = Enumerable.Range(0, 20)
            .Select(i => ReportFixture.Attempt(i.ToString(), [i % 2 == 0, i % 2 == 1])).ToArray();
        var full = ReportFixture.Report(exam, attempts);
        var summary = ExamStatistics.CreateSummary(exam, attempts);
        Assert.Equal(full.Questions, summary.Questions);
        Assert.Equal(50d, summary.Mean);
        Assert.All(summary.Questions, item =>
        {
            Assert.Equal(-1d, item.Discrimination);
            Assert.Equal("negative", item.Quality.Code);
        });
        var csv = Encoding.UTF8.GetString(ExamReportCsv.Create(summary));
        Assert.Contains("Negatif", csv);
        Assert.Contains(summary.Questions[0].Quality.Guidance, csv);
        Assert.All(csv.Split("\r\n", StringSplitOptions.RemoveEmptyEntries), row =>
            Assert.Equal(11, row.Split("\",\"").Length));
    }
}
