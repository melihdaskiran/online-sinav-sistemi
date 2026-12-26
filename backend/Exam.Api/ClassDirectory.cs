using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

// Classes are projected as read-only groups. Their membership is resolved again at exam assignment time.
internal static class ClassDirectory
{
    internal sealed record Lesson(string Id, string Institution, string Term, string ClassName, string Course, string[] StudentIds)
    {
        public string Label => $"{Institution} · {Term} · {ClassName} · {Course}";
    }

    public static IQueryable<Lesson> ForInstructor(ExamDbContext db, string instructorId) =>
        from period in db.AcademicPeriods.AsNoTracking()
        from room in period.Classes
        from lesson in room.Lessons
        where lesson.InstructorId == instructorId
        orderby period.Term descending, period.Institution, room.Name, lesson.Course
        select new Lesson(lesson.Id, period.Institution, period.Term, room.Name, lesson.Course,
            room.Members.Where(member => lesson.AllStudents || lesson.Members.Any(m => m.StudentId == member.StudentId))
                .Select(member => member.StudentId).ToArray());

    public static List<StudentGroup> AsGroups(ExamDbContext db, string instructorId)
    {
        var groups = new List<StudentGroup>();
        var lessons = ForInstructor(db, instructorId).ToArray();
        var ids = lessons.SelectMany(item => item.StudentIds).Distinct().ToArray();
        var eligible = db.Users.Where(user => ids.Contains(user.Id) && !user.Disabled && user.Role == ExamRoles.Student)
            .Select(user => user.Id).ToHashSet();
        foreach (var item in lessons)
        {
            var group = new StudentGroup
            {
                Id = "class-" + item.Id, InstructorId = instructorId,
                Name = item.Label, NormalizedName = item.Label.ToUpperInvariant()
            };
            group.Members.AddRange(item.StudentIds.Where(eligible.Contains).Select(id => new StudentGroupMember(group.Id, id)));
            groups.Add(group);
        }
        return groups;
    }
}
