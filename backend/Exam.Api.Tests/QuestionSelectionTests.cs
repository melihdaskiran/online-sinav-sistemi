namespace Exam.Api.Tests;

public sealed class QuestionSelectionTests
{
    // Topic names intentionally coincide. Quotas belong to the topic IDs.
    private static Question Item(string id, string topicId, string difficulty) =>
        new(id, "teacher", id, "Giriş", difficulty, ["A", "B"], 0) { TopicId = topicId };

    private static Question[] Select(ExamDefinition exam, string pattern)
    {
        var now = DateTimeOffset.UnixEpoch;
        var session = new ExamSession
        {
            Id = "attempt", ExamId = exam.Id, StudentId = "student", Deadline = now.AddMinutes(10)
        };
        Assert.Equal(exam.QuestionCount, pattern.Length);
        var selected = new List<Question>();
        foreach (var answer in pattern)
        {
            ExamService.SelectNextQuestion(exam, session, now);
            var id = session.SelectedQuestionIds.Last();
            var question = exam.QuestionPool.Single(item => item.Id == id);
            selected.Add(question);
            var correct = answer == 'D';
            session.Answers.Add(new StudentAnswer(id, correct ? 0 : 1, $"request-{id}", correct, 1));
            now = now.AddSeconds(1);
        }

        ExamService.SelectNextQuestion(exam, session, now);
        Assert.Equal(exam.QuestionCount, session.SelectedQuestionIds.Count);
        Assert.Distinct(session.SelectedQuestionIds);
        return selected.ToArray();
    }

    [Theory]
    [InlineData("DDDDD", "medium hard hard hard hard")]
    [InlineData("YYYYY", "medium easy easy easy easy")]
    [InlineData("DYYDD", "medium hard medium easy medium")]
    [InlineData("YDDYY", "medium easy medium hard medium")]
    public void AnswerChangesDifficultyWithinBoundsAndPreservesUnequalQuotas(string pattern, string expected)
    {
        TopicQuota[] quotas = [new("Giriş", 3, "A"), new("Giriş", 1, "B"), new("Giriş", 1, "C")];
        var bank = (from quota in quotas
                    from level in new[] { "easy", "medium", "hard" }
                    from index in Enumerable.Range(0, quota.Count)
                    select Item($"{quota.TopicId}-{level}-{index}", quota.TopicId!, level)).ToArray();
        var exam = new ExamDefinition("exam", "teacher", "Sınav", "adaptive", 10, quotas, bank);

        var selected = Select(exam, pattern);

        Assert.Equal("ABCAA", string.Concat(selected.Select(item => item.TopicId)));
        Assert.Equal(expected, string.Join(" ", selected.Select(item => item.Difficulty)));
    }

    [Fact]
    public void ExhaustedLevelPrefersEasierTieAndNextTargetUsesActualDifficulty()
    {
        var exam = new ExamDefinition("exam", "teacher", "Sınav", "adaptive", 10,
            [new("Giriş", 2, "A"), new("Giriş", 2, "B")],
            [
                Item("a1", "A", "hard"), Item("a2", "A", "medium"), Item("a3", "A", "easy"),
                Item("b1", "B", "hard"), Item("b2", "B", "hard"), Item("b3", "B", "medium")
            ]);

        // A's medium item is spent by step 3. A correct answer to the fallback easy item targets medium.
        Assert.Equal(["a2", "b1", "a3", "b3"], Select(exam, "DYDD").Select(item => item.Id).ToArray());
    }

    [Fact]
    public void MissingHardQuestionFallsBackToNearestUnusedLevelInSameTopic()
    {
        var exam = new ExamDefinition("exam", "teacher", "Sınav", "adaptive", 10,
            [new("Giriş", 2, "A")],
            [Item("a1", "A", "easy"), Item("a2", "A", "medium"), Item("a3", "A", "medium")]);

        Assert.Equal(["a2", "a3"], Select(exam, "DD").Select(item => item.Id).ToArray());
    }

    [Fact]
    public void FixedSelectionIsIndependentOfAnswerHistory()
    {
        var exam = new ExamDefinition("exam", "teacher", "Sınav", "fixed", 10,
            [new("Giriş", 2, "A")],
            [Item("a1", "A", "medium"), Item("a2", "A", "easy"), Item("a3", "A", "hard")]);

        Assert.Equal(Select(exam, "DD"), Select(exam, "YY"));
    }
}
