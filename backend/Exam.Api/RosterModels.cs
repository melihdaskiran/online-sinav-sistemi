namespace Exam.Api;

internal sealed class AcademicPeriod
{
    public string Id { get; init; } = Guid.NewGuid().ToString("N");
    public required string Institution { get; init; }
    public required string Term { get; init; }
    public required string InstitutionKey { get; init; }
    public required string TermKey { get; init; }
    public List<SchoolClass> Classes { get; init; } = [];
}

internal sealed class SchoolClass
{
    public string Id { get; init; } = Guid.NewGuid().ToString("N");
    public required string PeriodId { get; init; }
    public required string Name { get; init; }
    public required string NameKey { get; init; }
    public List<ClassMember> Members { get; init; } = [];
    public List<TeachingAssignment> Lessons { get; init; } = [];
}

internal sealed record ClassMember(string ClassId, string StudentId);

internal sealed class TeachingAssignment
{
    public string Id { get; init; } = Guid.NewGuid().ToString("N");
    public required string ClassId { get; init; }
    public required string InstructorId { get; init; }
    public required string Course { get; init; }
    public required string CourseKey { get; init; }
    public bool AllStudents { get; set; } = true;
    public List<LessonMember> Members { get; init; } = [];
}

internal sealed record LessonMember(string AssignmentId, string StudentId);
internal sealed record RosterPeriodRequest(string? Institution, string? Term);
internal sealed record RosterPeriodView(string Id, string Institution, string Term);
internal sealed record RosterClassRequest(string? Name);
internal sealed record LessonSelection(string[]? StudentIds, bool ExpectedAllStudents, string[]? ExpectedStudentIds, string[]? ExpectedRoster);
internal sealed record RosterRow(string? Email, string? ClassName, string? Course, string? Name, string? Password,
    string[]? StudentIds = null);
internal sealed record RosterBatch(string? Institution, string? Term, string? Kind, RosterRow?[]? Rows);
internal sealed record RosterRowResult(string Status, string Message, string? Field = null);
internal sealed record RosterResult(int Created, int Linked, int Skipped, RosterRowResult[] Rows);
internal sealed record SpreadsheetRequest(string? Data);
