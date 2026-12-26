namespace Exam.Api;

internal sealed record InstructorAffiliation(string InstructorId, string Institution);

internal sealed record InstructorStudentLink(
    string Id, string Name, string Email, bool Disabled, bool ViaGroup, bool ViaExam)
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string[]? ClassLinks { get; init; }
}

internal sealed record InstructorLinksView(string[] Institutions, InstructorStudentLink[] Students)
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string[]? Assignments { get; init; }
}

internal sealed record SetInstructorInstitutionsRequest(string?[]? Institutions, string?[]? ExpectedInstitutions);
