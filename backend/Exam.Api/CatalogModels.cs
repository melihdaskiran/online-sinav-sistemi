namespace Exam.Api;

internal sealed class Course
{
    public required string Id { get; init; }
    public required string InstructorId { get; init; }
    public required string Name { get; set; }
    public required string NormalizedName { get; set; }
    public List<CourseTopic> Topics { get; init; } = [];
}

internal sealed class CourseTopic
{
    public required string Id { get; init; }
    public required string CourseId { get; init; }
    public required string Name { get; set; }
    public required string NormalizedName { get; set; }
}

internal sealed record CourseView(string Id, string Name, CourseTopicView[] Topics);
internal sealed record CourseTopicView(string Id, string Name);
internal sealed record CatalogNameRequest(string? Name);
internal sealed record QuestionArchiveRequest(bool? Archived);
internal sealed record TopicQuotaRequest(string? Topic, int Count, string? TopicId);
