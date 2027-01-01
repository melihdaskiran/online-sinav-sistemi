namespace Exam.Api;

internal static class StudentTopicStatistics
{
    public static StudentTopicResult[] Create(ExamDefinition exam, ExamSession session)
    {
        // The frozen pool can contain alternatives never presented to this student.
        // Only committed answers count, and the original quota includes unanswered slots.
        var answers = session.Answers.ToDictionary(answer => answer.QuestionId);
        var byQuota = exam.QuestionPool.Where(question => answers.ContainsKey(question.Id))
            .ToLookup(question => exam.TopicQuotas.Single(quota => ExamService.MatchesTopic(quota, question)),
                question => answers[question.Id]);

        return exam.TopicQuotas.Select(quota => new StudentTopicResult(
            quota.Topic, quota.TopicId, quota.Count, byQuota[quota].Count(),
            byQuota[quota].Count(answer => answer.Correct))).ToArray();
    }
}
