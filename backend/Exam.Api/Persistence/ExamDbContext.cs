using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;

namespace Exam.Api;

internal sealed class InstructorApiKey
{
    public required string InstructorId { get; init; }
    public required string Provider { get; init; }
    public required string ProtectedKey { get; set; }
}

internal sealed class ExamDbContext(DbContextOptions<ExamDbContext> options) : DbContext(options)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private static readonly ValueComparer<TopicQuota[]> TopicQuotasComparer = new(
        (first, second) => first == second || first != null && second != null && first.SequenceEqual(second),
        quotas => quotas.Aggregate(0, (hash, quota) => HashCode.Combine(hash, quota)),
        quotas => quotas.ToArray());

    private static readonly ValueComparer<Question[]> QuestionPoolComparer = new(
        (first, second) => SameQuestionPool(first, second),
        questions => questions.Aggregate(0, (hash, question) => HashCode.Combine(hash, question.Id)),
        questions => SnapshotQuestionPool(questions));

    public DbSet<ExamUser> Users => Set<ExamUser>();
    public DbSet<InstructorAffiliation> InstructorAffiliations => Set<InstructorAffiliation>();
    public DbSet<InstructorApiKey> InstructorApiKeys => Set<InstructorApiKey>();
    public DbSet<LoginSession> LoginSessions => Set<LoginSession>();
    public DbSet<PasswordRecovery> PasswordRecoveries => Set<PasswordRecovery>();
    public DbSet<AccountAuditEntry> AccountAuditEntries => Set<AccountAuditEntry>();
    public DbSet<StudentGroup> StudentGroups => Set<StudentGroup>();
    public DbSet<AcademicPeriod> AcademicPeriods => Set<AcademicPeriod>();
    public DbSet<SchoolClass> SchoolClasses => Set<SchoolClass>();
    public DbSet<TeachingAssignment> TeachingAssignments => Set<TeachingAssignment>();
    public DbSet<Course> Courses => Set<Course>();
    public DbSet<CourseTopic> CourseTopics => Set<CourseTopic>();
    public DbSet<Question> Questions => Set<Question>();
    public DbSet<ExamDefinition> Exams => Set<ExamDefinition>();
    public DbSet<SessionRecord> Sessions => Set<SessionRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<ExamUser>(user =>
        {
            user.ToTable("users");
            user.HasIndex(item => item.Email).IsUnique();
            user.Property(item => item.Disabled).HasDefaultValue(false);
        });

        modelBuilder.Entity<InstructorAffiliation>(affiliation =>
        {
            affiliation.ToTable("instructor_affiliations");
            affiliation.HasKey(item => new { item.InstructorId, item.Institution });
            affiliation.Property(item => item.Institution).HasMaxLength(160);
            affiliation.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<InstructorApiKey>(key =>
        {
            key.ToTable("instructor_api_keys");
            key.HasKey(item => new { item.InstructorId, item.Provider });
            key.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LoginSession>(session =>
        {
            session.ToTable("login_sessions");
            session.HasIndex(item => item.ExpiresAt);
            session.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.UserId);
        });

        modelBuilder.Entity<PasswordRecovery>(recovery =>
        {
            recovery.ToTable("password_recoveries", table =>
                table.HasCheckConstraint("CK_password_recoveries_hash_size", """octet_length("CodeHash") = 32"""));
            recovery.HasKey(item => item.UserId);
            recovery.HasOne<ExamUser>().WithOne().HasForeignKey<PasswordRecovery>(item => item.UserId);
        });

        modelBuilder.Entity<AccountAuditEntry>(audit =>
        {
            audit.ToTable("account_audit_entries");
            audit.HasIndex(item => item.At);
            audit.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.ActorUserId)
                .OnDelete(DeleteBehavior.Restrict);
            audit.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.TargetUserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<AcademicPeriod>(period =>
        {
            period.ToTable("academic_periods");
            period.HasIndex(item => new { item.InstitutionKey, item.TermKey }).IsUnique();
            period.HasMany(item => item.Classes).WithOne().HasForeignKey(item => item.PeriodId);
        });

        modelBuilder.Entity<SchoolClass>(room =>
        {
            room.ToTable("school_classes");
            room.HasIndex(item => new { item.PeriodId, item.NameKey }).IsUnique();
            room.HasMany(item => item.Members).WithOne().HasForeignKey(item => item.ClassId);
            room.HasMany(item => item.Lessons).WithOne().HasForeignKey(item => item.ClassId);
        });

        modelBuilder.Entity<ClassMember>(member =>
        {
            member.ToTable("class_members");
            member.HasKey(item => new { item.ClassId, item.StudentId });
            member.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.StudentId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<TeachingAssignment>(lesson =>
        {
            lesson.ToTable("teaching_assignments");
            lesson.HasIndex(item => new { item.InstructorId, item.ClassId, item.CourseKey }).IsUnique();
            lesson.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Restrict);
            lesson.HasMany(item => item.Members).WithOne().HasForeignKey(item => item.AssignmentId);
        });

        modelBuilder.Entity<LessonMember>(member =>
        {
            member.ToTable("lesson_members");
            member.HasKey(item => new { item.AssignmentId, item.StudentId });
            member.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.StudentId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<StudentGroup>(group =>
        {
            group.ToTable("student_groups");
            group.HasIndex(item => new { item.InstructorId, item.NormalizedName }).IsUnique();
            group.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Restrict);
            group.HasMany(item => item.Members).WithOne().HasForeignKey(item => item.GroupId);
        });

        modelBuilder.Entity<StudentGroupMember>(member =>
        {
            member.ToTable("student_group_members");
            member.HasKey(item => new { item.GroupId, item.StudentId });
            member.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.StudentId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<Course>(course =>
        {
            course.ToTable("courses");
            course.HasIndex(item => new { item.InstructorId, item.NormalizedName }).IsUnique();
            course.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Restrict);
            course.HasMany(item => item.Topics).WithOne().HasForeignKey(item => item.CourseId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<CourseTopic>(topic =>
        {
            topic.ToTable("course_topics");
            topic.HasIndex(item => new { item.CourseId, item.NormalizedName }).IsUnique();
        });

        modelBuilder.Entity<Question>(question =>
        {
            question.ToTable("questions");
            question.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Restrict);
            question.HasOne<CourseTopic>().WithMany().HasForeignKey(item => item.TopicId)
                .OnDelete(DeleteBehavior.Restrict);
            question.Property(item => item.Archived).HasDefaultValue(false);
        });

        modelBuilder.Entity<ExamDefinition>(exam =>
        {
            exam.ToTable("exams", table =>
            {
                table.HasCheckConstraint("CK_exams_access_window",
                    """("OpensAt" IS NULL AND "ClosesAt" IS NULL) OR ("OpensAt" IS NOT NULL AND "ClosesAt" IS NOT NULL AND "OpensAt" < "ClosesAt")""");
                table.HasCheckConstraint("CK_exams_published_window",
                    """NOT "Published" OR ("OpensAt" IS NOT NULL AND "ClosesAt" IS NOT NULL)""");
                table.HasCheckConstraint("CK_exams_results_publication",
                    """("ResultsPublishedAt" IS NULL OR "ClosesAt" IS NULL OR "ResultsPublishedAt" >= "ClosesAt")""");
            });
            exam.Ignore(item => item.QuestionCount);
            exam.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.InstructorId)
                .OnDelete(DeleteBehavior.Restrict);
            exam.HasMany(item => item.Assignments).WithOne().HasForeignKey(item => item.ExamId);
            exam.Property(item => item.TopicQuotas)
                .HasConversion(
                    quotas => JsonSerializer.Serialize(quotas, JsonOptions),
                    json => JsonSerializer.Deserialize<TopicQuota[]>(json, JsonOptions)!,
                    TopicQuotasComparer)
                .HasColumnType("jsonb");
            exam.Property(item => item.QuestionPool)
                .HasConversion(
                    questions => JsonSerializer.Serialize(questions, JsonOptions),
                    json => JsonSerializer.Deserialize<Question[]>(json, JsonOptions)!,
                    QuestionPoolComparer)
                .HasColumnType("jsonb");
        });

        modelBuilder.Entity<ExamAssignment>(assignment =>
        {
            assignment.ToTable("exam_assignments");
            assignment.HasKey(item => new { item.ExamId, item.StudentId });
            assignment.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.StudentId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<SessionRecord>(session =>
        {
            session.ToTable("exam_sessions", table =>
            {
                table.HasCheckConstraint("CK_exam_sessions_activity_pair",
                    """("LastActivityLoginId" IS NULL) = ("LastActivityAt" IS NULL)""");
                table.HasCheckConstraint("CK_exam_sessions_answer_draft",
                    """
                    ("DraftQuestionId" IS NULL AND "DraftOptionIndex" IS NULL AND "DraftVersion" IS NULL)
                    OR ("DraftQuestionId" IS NOT NULL AND char_length("DraftQuestionId") BETWEEN 1 AND 100
                        AND "DraftOptionIndex" IS NOT NULL AND "DraftOptionIndex" BETWEEN 0 AND 5
                        AND "DraftVersion" IS NOT NULL AND "DraftVersion" > 0)
                    """);
            });
            session.HasIndex(item => new { item.ExamId, item.StudentId }).IsUnique();
            session.Property(item => item.ReviewOutcome).HasMaxLength(16);
            session.Property(item => item.ReviewReason).HasMaxLength(1000);
            session.HasOne<ExamDefinition>().WithMany().HasForeignKey(item => item.ExamId)
                .OnDelete(DeleteBehavior.Restrict);
            session.HasOne<ExamUser>().WithMany().HasForeignKey(item => item.StudentId)
                .OnDelete(DeleteBehavior.Restrict);
            session.HasMany(item => item.SelectedQuestions).WithOne().HasForeignKey(item => item.SessionId);
            session.HasMany(item => item.Answers).WithOne().HasForeignKey(item => item.SessionId);
            session.HasMany(item => item.Events).WithOne().HasForeignKey(item => item.SessionId);
        });

        modelBuilder.Entity<SessionQuestionRecord>(question =>
        {
            question.ToTable("session_questions");
            question.HasKey(item => new { item.SessionId, item.QuestionId });
            question.HasIndex(item => new { item.SessionId, item.Position }).IsUnique();
            question.HasOne<Question>().WithMany().HasForeignKey(item => item.QuestionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<AnswerRecord>(answer =>
        {
            answer.ToTable("student_answers");
            answer.HasKey(item => new { item.SessionId, item.QuestionId });
            answer.HasIndex(item => new { item.SessionId, item.RequestId }).IsUnique();
            answer.HasOne<SessionQuestionRecord>().WithOne()
                .HasForeignKey<AnswerRecord>(item => new { item.SessionId, item.QuestionId });
        });

        modelBuilder.Entity<EventRecord>(item =>
        {
            item.ToTable("security_events");
            item.HasKey(entry => new { entry.SessionId, entry.Id });
            item.HasIndex(entry => new { entry.SessionId, entry.Position }).IsUnique();
        });
    }

    private static bool SameQuestionPool(Question[]? first, Question[]? second) =>
        first == second || first != null && second != null && first.Length == second.Length &&
        first.Zip(second, SameQuestion).All(equal => equal);

    private static bool SameQuestion(Question first, Question second) =>
        first == second || first.Id == second.Id && first.InstructorId == second.InstructorId &&
        first.Prompt == second.Prompt && first.Topic == second.Topic && first.Difficulty == second.Difficulty &&
        first.CorrectIndex == second.CorrectIndex && first.Options.SequenceEqual(second.Options) &&
        first.TopicId == second.TopicId && first.Archived == second.Archived;

    private static Question[] SnapshotQuestionPool(Question[] questions) =>
        questions.Select(question => question with { Options = question.Options.ToArray() }).ToArray();
}

internal sealed class ExamDbContextDesignFactory : IDesignTimeDbContextFactory<ExamDbContext>
{
    public ExamDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<ExamDbContext>();
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__ExamDatabase");
        // Schema generation needs provider metadata but does not connect to a database.
        options.UseNpgsql(connection ?? "Host=localhost;Database=exam_design");
        return new ExamDbContext(options.Options);
    }
}
