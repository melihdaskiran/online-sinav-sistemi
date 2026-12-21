using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed partial class CatalogService(IDbContextFactory<ExamDbContext> factory, ExamTransactionGate transactionGate,
    IDataProtectionProvider dataProtection)
{
    private const string DefaultCourseName = "Genel";
    private const string DefaultCourseNormalizedName = "GENEL";

    public async Task<CourseView[]> ListCoursesAsync(string instructorId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await RequireInstructorAsync(db, instructorId, cancellation);
        var courses = await db.Courses.AsNoTracking().Where(course => course.InstructorId == instructorId)
            .Include(course => course.Topics).OrderBy(course => course.NormalizedName).ToArrayAsync(cancellation);
        return courses.Select(View).ToArray();
    }

    public Task<CourseView> SaveCourseAsync(string instructorId, string? courseId, CatalogNameRequest request,
        CancellationToken cancellation)
    {
        var name = RequireName(request.Name, "Ders adı");
        return WriteAsync(instructorId, async db =>
        {
            var normalized = await NormalizeNameAsync(db, name, cancellation);
            var defaultCourseId = DefaultCourseId(instructorId);
            var course = courseId is null ? new Course
            {
                Id = normalized == DefaultCourseNormalizedName ? defaultCourseId : NewId(),
                InstructorId = instructorId,
                Name = name,
                NormalizedName = normalized
            } :
                await FindCourseAsync(db, instructorId, courseId, cancellation);
            if (course.Id != defaultCourseId && normalized == DefaultCourseNormalizedName)
            {
                throw new ApiError(409, "Genel adı varsayılan ders için ayrılmıştır.");
            }
            if (await db.Courses.AnyAsync(other => other.InstructorId == instructorId &&
                (courseId == null || other.Id != course.Id) && (other.NormalizedName == normalized || other.Id == course.Id), cancellation))
            {
                throw new ApiError(409, "Bu adla bir dersiniz zaten var.");
            }

            course.Name = name;
            course.NormalizedName = normalized;
            if (courseId is null) db.Courses.Add(course);
            return View(course);
        }, cancellation);
    }

    public Task<CourseTopicView> SaveTopicAsync(string instructorId, string courseId, string? topicId, CatalogNameRequest request,
        CancellationToken cancellation)
    {
        var name = RequireName(request.Name, "Konu adı");
        return WriteAsync(instructorId, async db =>
        {
            var course = await FindCourseAsync(db, instructorId, courseId, cancellation);
            var normalized = await NormalizeNameAsync(db, name, cancellation);
            var topic = topicId is null ? NewTopic(course.Id, name, normalized) :
                course.Topics.Find(candidate => candidate.Id == topicId) ?? throw TopicNotFound();
            if (course.Topics.Exists(other => other.Id != topic.Id && other.NormalizedName == normalized))
            {
                throw new ApiError(409, "Bu derste aynı adla bir konu zaten var.");
            }

            if (topicId is null)
            {
                db.CourseTopics.Add(topic);
            }
            else if (topic.Name != name)
            {
                topic.Name = name;
                topic.NormalizedName = normalized;
                // The bank shows the current label. Existing exams keep their JSON snapshots.
                await db.Questions.Where(question => question.InstructorId == instructorId && question.TopicId == topic.Id)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(question => question.Topic, name), cancellation);
            }
            return View(topic);
        }, cancellation);
    }

    public async Task<QuestionView[]> ListQuestionsAsync(string instructorId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await RequireInstructorAsync(db, instructorId, cancellation);
        var questions = await db.Questions.AsNoTracking().Where(question => question.InstructorId == instructorId)
            .OrderBy(question => question.Id).ToArrayAsync(cancellation);
        return questions.Select(View).ToArray();
    }

    public Task<QuestionView> SaveQuestionAsync(string instructorId, string? questionId, CreateQuestionRequest request,
        CancellationToken cancellation)
    {
        var difficulty = RequireDifficulty(request.Difficulty);
        var (prompt, options, correctIndex) = ValidateQuestion(request.Prompt, request.Options, request.CorrectIndex);

        return WriteAsync(instructorId, async db =>
        {
            var existing = questionId is null ? null : await FindQuestionAsync(db, instructorId, questionId, cancellation);
            var topic = request.TopicId is null && existing is null
                ? await FindOrCreateDefaultTopicAsync(db, instructorId, RequireLegacyTopicName(request.Topic), cancellation)
                : await FindOwnedTopicAsync(db, instructorId, RequireText(request.TopicId, "Konu kimliği", 1, 100), cancellation);
            var question = new Question(existing?.Id ?? NewId(), instructorId, prompt, topic.Name, difficulty, options, correctIndex)
            {
                TopicId = topic.Id,
                Archived = existing?.Archived ?? false
            };
            if (existing is null) db.Questions.Add(question);
            else db.Entry(existing).CurrentValues.SetValues(question);
            return View(question);
        }, cancellation);
    }

    private static string RequireDifficulty(string? value) => value is "easy" or "medium" or "hard"
        ? value : throw new ApiError(400, "Geçerli bir zorluk düzeyi seçin.");

    private static QuestionDraft ValidateQuestion(string? text, string?[]? choices, int? index)
    {
        var prompt = RequireText(text, "Soru metni", 3, 500);
        if (choices is not { Length: >= 2 and <= 6 } ||
            index is not int correctIndex || correctIndex < 0 || correctIndex >= choices.Length)
        {
            throw new ApiError(400, "2–6 seçenek ve geçerli bir doğru cevap gerekir.");
        }
        var options = choices.Select(choice => RequireText(choice, "Seçenek", 1, 200)).ToArray();
        if (options.Distinct(StringComparer.OrdinalIgnoreCase).Count() != options.Length)
        {
            throw new ApiError(400, "Cevap seçenekleri farklı olmalıdır.");
        }
        return new QuestionDraft(prompt, options, correctIndex);
    }

    public Task<QuestionView> ArchiveQuestionAsync(string instructorId, string questionId, QuestionArchiveRequest request,
        CancellationToken cancellation)
    {
        if (request.Archived is not bool archived)
        {
            throw new ApiError(400, "Sorunun arşiv durumu belirtilmelidir.");
        }
        return WriteAsync(instructorId, async db =>
        {
            var question = await FindQuestionAsync(db, instructorId, questionId, cancellation);
            question.Archived = archived;
            return View(question);
        }, cancellation);
    }

    internal static string DefaultCourseId(string instructorId) => $"genel-{instructorId}";

    internal async Task<Dictionary<string, string>> NormalizeLegacyTopicsAsync(string[] names, CancellationToken cancellation)
    {
        if (names.Length == 0) return new(StringComparer.Ordinal);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        var normalized = await db.Database.SqlQuery<string>($"""
            SELECT upper(value) AS "Value"
            FROM unnest(CAST({names} AS text[])) WITH ORDINALITY AS entry(value, position)
            ORDER BY position
            """).ToArrayAsync(cancellation);
        return names.Zip(normalized).ToDictionary(pair => pair.First, pair => pair.Second, StringComparer.Ordinal);
    }

    private static Task<string> NormalizeNameAsync(ExamDbContext db, string name, CancellationToken cancellation) =>
        db.Database.SqlQuery<string>($"SELECT upper({name}) AS \"Value\"").SingleAsync(cancellation);

    internal static string RequireLegacyTopicName(string? value) => RequireText(value, "Konu", 1, 80);

    private static string RequireName(string? value, string field)
    {
        var name = RequireText(value, field, 1, 80);
        if (name.Any(char.IsControl)) throw new ApiError(400, $"{field} denetim karakteri içeremez.");
        return name;
    }

    private async Task<TResult> WriteAsync<TResult>(string instructorId, Func<ExamDbContext, Task<TResult>> update,
        CancellationToken cancellation)
    {
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireInstructorAsync(db, instructorId, cancellation);
        var result = await update(db);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return result;
    }

    private static async Task RequireInstructorAsync(ExamDbContext db, string instructorId, CancellationToken cancellation)
    {
        if (!await db.Users.AnyAsync(user => user.Id == instructorId && user.Role == ExamRoles.Instructor && !user.Disabled,
                cancellation))
        {
            throw new ApiError(401, "Oturum artık geçerli değil.");
        }
    }

    private static async Task<Course> FindCourseAsync(ExamDbContext db, string instructorId, string courseId,
        CancellationToken cancellation) =>
        await db.Courses.Include(course => course.Topics)
            .SingleOrDefaultAsync(course => course.Id == courseId && course.InstructorId == instructorId, cancellation)
            ?? throw new ApiError(404, "Ders bulunamadı.");

    private static async Task<CourseTopic> FindOwnedTopicAsync(ExamDbContext db, string instructorId, string topicId,
        CancellationToken cancellation) =>
        await db.Courses.Where(course => course.InstructorId == instructorId).SelectMany(course => course.Topics)
            .SingleOrDefaultAsync(topic => topic.Id == topicId, cancellation) ?? throw TopicNotFound();

    private static async Task<Question> FindQuestionAsync(ExamDbContext db, string instructorId, string questionId,
        CancellationToken cancellation) =>
        await db.Questions.SingleOrDefaultAsync(question => question.Id == questionId && question.InstructorId == instructorId, cancellation)
            ?? throw new ApiError(404, "Soru bulunamadı.");

    private static async Task<CourseTopic> FindOrCreateDefaultTopicAsync(ExamDbContext db, string instructorId, string name,
        CancellationToken cancellation)
    {
        var courseId = DefaultCourseId(instructorId);
        if (!await db.Courses.AnyAsync(course => course.Id == courseId && course.InstructorId == instructorId, cancellation))
        {
            db.Courses.Add(new Course
            {
                Id = courseId,
                InstructorId = instructorId,
                Name = DefaultCourseName,
                NormalizedName = DefaultCourseNormalizedName
            });
        }
        var normalized = await NormalizeNameAsync(db, name, cancellation);
        var topic = await db.CourseTopics.SingleOrDefaultAsync(item => item.CourseId == courseId && item.NormalizedName == normalized,
            cancellation);
        if (topic is not null) return topic;

        topic = NewTopic(courseId, name, normalized);
        db.CourseTopics.Add(topic);
        return topic;
    }

    private static string RequireText(string? value, string field, int minimum, int maximum)
    {
        var trimmed = value?.Trim();
        if (trimmed is null || trimmed.Length < minimum || trimmed.Length > maximum || trimmed.Contains('\0'))
        {
            throw new ApiError(400, $"{field} {minimum}–{maximum} geçerli karakter içermelidir.");
        }
        return trimmed;
    }

    private static CourseTopic NewTopic(string courseId, string name, string normalized) => new()
    {
        Id = NewId(), CourseId = courseId, Name = name, NormalizedName = normalized
    };

    private static CourseView View(Course course) => new(course.Id, course.Name,
        course.Topics.OrderBy(topic => topic.NormalizedName, StringComparer.Ordinal).Select(View).ToArray());

    private static CourseTopicView View(CourseTopic topic) => new(topic.Id, topic.Name);

    private static QuestionView View(Question question) => new(question.Id, question.Prompt, question.Topic,
        question.Difficulty, question.Options, question.CorrectIndex, question.TopicId, question.Archived);

    private static ApiError TopicNotFound() => new(404, "Konu bulunamadı.");

    private static string NewId() => Guid.NewGuid().ToString("N");
}
