namespace Exam.Api;

internal sealed record InstructorAffiliation(string InstructorId, string Institution);

internal sealed record InstructorStudentLink(
    string Id, string Name, string Email, bool Disabled, bool ViaGroup, bool ViaExam);

internal sealed record InstructorLinksView(string[] Institutions, InstructorStudentLink[] Students);

internal sealed record SetInstructorInstitutionsRequest(string?[]? Institutions, string?[]? ExpectedInstitutions);
