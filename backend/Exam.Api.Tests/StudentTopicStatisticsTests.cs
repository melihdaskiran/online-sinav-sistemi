namespace Exam.Api.Tests;

public sealed class StudentTopicStatisticsTests
{
    [Fact]
    public void CancelledSessionDoesNotContributeToPublishedTopicsOrQuestionStatistics()
    {
        var exam = ReportFixture.Exam(2);
        var session = ReportFixture.Attempt("cancelled", [true, false]);
        session.Status = "cancelled";
        exam.ResultsPublishedAt = session.CompletedAt;
        var state = new ExamState
        {
            Users = [new ExamUser(session.StudentId, "cancelled@exam-test.invalid", "Öğrenci", ExamRoles.Student, "unused")],
            Exams = [exam],
            Sessions = [session]
        };

        Assert.Empty(ExamService.ListStudentResults(state, session.StudentId));
        var summary = ExamStatistics.CreateSummary(exam, [session]);
        Assert.All(summary.Questions, item =>
        {
            Assert.Equal(0, item.AnsweredCount);
            Assert.Equal(0, item.DiscriminationSampleSize);
            Assert.Equal("insufficient", item.Quality.Code);
        });
    }

    [Fact]
    public void TopicsRespectResultPublicationAndStudentOwnership()
    {
        var exam = ReportFixture.Exam(2);
        var session = ReportFixture.Attempt("own", [true, false]);
        var active = new ExamSession
        {
            Id = "active", StudentId = session.StudentId, ExamId = "another-exam", Deadline = session.Deadline
        };
        var other = ReportFixture.Attempt("other", [true, true]);
        var state = new ExamState
        {
            Users = [new ExamUser(session.StudentId, "student@exam-test.invalid", "Öğrenci", ExamRoles.Student, "unused")],
            Exams = [exam, exam with { Id = active.ExamId }],
            Sessions = [session, active, other]
        };

        var pending = Assert.Single(ExamService.ListStudentResults(state, session.StudentId));
        Assert.Null(pending.Score);
        Assert.Null(pending.CorrectCount);
        Assert.Null(pending.Topics);

        exam.ResultsPublishedAt = session.CompletedAt;
        var published = Assert.Single(ExamService.ListStudentResults(state, session.StudentId));
        Assert.Equal(50d, published.Score);
        Assert.Equal(new StudentTopicResult("Konu", null, 2, 2, 1), Assert.Single(published.Topics!));
    }

    [Fact]
    public void AdaptiveEarlyFinishCountsCommittedAnswersByIdAndPreservesUnfilledQuotas()
    {
        var exam = ReportFixture.Exam(5, "adaptive");
        var items = exam.QuestionPool;
        exam = exam with
        {
            TopicQuotas = [new("Giriş", 2, "a"), new("Giriş", 1, "b"), new("Graf", 1, "c")],
            QuestionPool =
            [
                items[0] with { Topic = "Giriş", TopicId = "a" },
                items[1] with { Topic = "Giriş", TopicId = "b" },
                items[2] with { Topic = "Graf", TopicId = "c" },
                items[3] with { Topic = "Giriş", TopicId = "a" },
                items[4] with { Topic = "Giriş", TopicId = "a" }
            ]
        };
        var session = ReportFixture.Attempt("early", [true, false]);
        session.SelectedQuestionIds.AddRange(["q1", "q2", "q3"]);
        session.AnswerDraft = new AnswerDraft("q3", 0, 1);

        var topics = StudentTopicStatistics.Create(exam, session);

        Assert.Equal([
            new StudentTopicResult("Giriş", "a", 2, 1, 1),
            new StudentTopicResult("Giriş", "b", 1, 1, 0),
            new StudentTopicResult("Graf", "c", 1, 0, 0)
        ], topics);
        Assert.Equal(exam.QuestionCount, topics.Sum(topic => topic.QuestionCount));
        Assert.Equal(ExamService.CalculateResult(session, exam).CorrectCount, topics.Sum(topic => topic.CorrectCount));
    }

    [Fact]
    public void LegacyQuotaKeepsItsSnapshotLabelAndMatchesCaseInsensitively()
    {
        var exam = ReportFixture.Exam(2) with { TopicQuotas = [new("KONU", 2)] };
        var session = ReportFixture.Attempt("partial", [false]);
        session.Status = "expired";

        var topic = Assert.Single(StudentTopicStatistics.Create(exam, session));

        Assert.Equal(new StudentTopicResult("KONU", null, 2, 1, 0), topic);
    }
}
