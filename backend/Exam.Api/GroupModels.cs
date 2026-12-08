namespace Exam.Api;

internal sealed class StudentGroup
{
    public required string Id { get; init; }
    public required string InstructorId { get; init; }
    public required string Name { get; init; }
    public required string NormalizedName { get; init; }
    public List<StudentGroupMember> Members { get; init; } = [];
}

internal sealed record StudentGroupMember(string GroupId, string StudentId);

internal sealed record GroupStudentView(string Id, string Email, string Name);
internal sealed record StudentGroupView(string Id, string Name, GroupStudentView[] Students);

internal sealed record CreateStudentGroupRequest(string? Name, string?[]? StudentEmails);
internal sealed record ReplaceGroupStudentsRequest(string?[]? StudentEmails);
