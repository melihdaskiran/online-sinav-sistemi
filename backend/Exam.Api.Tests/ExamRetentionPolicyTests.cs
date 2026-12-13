using Microsoft.Extensions.Configuration;

namespace Exam.Api.Tests;

public sealed class ExamRetentionPolicyTests
{
    [Fact]
    public void RetentionRequiresAnExplicitModeEvenWhenDaysAreConfigured()
    {
        Assert.Equal(new ExamRetentionPolicy(ExamRetentionMode.Disabled, 0), Read(null, "30"));
    }

    [Theory]
    [InlineData("dry-run", false)]
    [InlineData("apply", true)]
    public void EnabledModesRequireAnExplicitPeriod(string mode, bool applies)
    {
        Assert.Equal(new ExamRetentionPolicy(applies ? ExamRetentionMode.Apply : ExamRetentionMode.DryRun, 30), Read(mode, "30"));
    }

    [Theory]
    [InlineData("dry-run", null)]
    [InlineData("apply", null)]
    [InlineData("apply", "0")]
    [InlineData("apply", "-1")]
    [InlineData("apply", "1.5")]
    public void RejectsIncompleteOrInvalidEnabledSettings(string mode, string? days)
    {
        var failure = Assert.Throws<InvalidOperationException>(() => Read(mode, days));
        Assert.Contains("ExamRetention:Days", failure.Message);
    }

    [Theory]
    [InlineData("2")]
    [InlineData("unknown")]
    public void RejectsUnrecognizedModes(string mode)
    {
        var failure = Assert.Throws<InvalidOperationException>(() => Read(mode, "30"));
        Assert.Contains("ExamRetention:Mode", failure.Message);
    }

    private static ExamRetentionPolicy Read(string? mode, string? days) => ExamRetentionPolicy.Read(new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?> { ["ExamRetention:Mode"] = mode, ["ExamRetention:Days"] = days })
        .Build());
}
