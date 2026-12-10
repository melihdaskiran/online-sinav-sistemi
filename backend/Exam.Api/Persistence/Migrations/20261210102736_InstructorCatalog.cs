using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InstructorCatalog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "Archived",
                table: "questions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "TopicId",
                table: "questions",
                type: "text",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "courses",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    InstructorId = table.Column<string>(type: "text", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NormalizedName = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_courses", x => x.Id);
                    table.ForeignKey(
                        name: "FK_courses_users_InstructorId",
                        column: x => x.InstructorId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "course_topics",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    CourseId = table.Column<string>(type: "text", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NormalizedName = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_course_topics", x => x.Id);
                    table.ForeignKey(
                        name: "FK_course_topics_courses_CourseId",
                        column: x => x.CourseId,
                        principalTable: "courses",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_questions_TopicId",
                table: "questions",
                column: "TopicId");

            migrationBuilder.CreateIndex(
                name: "IX_course_topics_CourseId_NormalizedName",
                table: "course_topics",
                columns: new[] { "CourseId", "NormalizedName" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_courses_InstructorId_NormalizedName",
                table: "courses",
                columns: new[] { "InstructorId", "NormalizedName" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_questions_course_topics_TopicId",
                table: "questions",
                column: "TopicId",
                principalTable: "course_topics",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // Link the question bank only. Existing exam pools and quota labels remain as recorded.
            migrationBuilder.Sql("""
                INSERT INTO courses ("Id", "InstructorId", "Name", "NormalizedName")
                SELECT DISTINCT 'genel-' || "InstructorId", "InstructorId", 'Genel', upper('Genel')
                FROM questions;

                INSERT INTO course_topics ("Id", "CourseId", "Name", "NormalizedName")
                SELECT replace(gen_random_uuid()::text, '-', ''), 'genel-' || owner_id, topic_name, normalized_name
                FROM (
                    SELECT DISTINCT ON ("InstructorId", upper("Topic"))
                        "InstructorId" AS owner_id, "Topic" AS topic_name, upper("Topic") AS normalized_name
                    FROM questions
                    ORDER BY "InstructorId", upper("Topic"), "Id"
                ) AS existing_topics;

                UPDATE questions AS question
                SET "TopicId" = topic."Id"
                FROM course_topics AS topic
                WHERE topic."CourseId" = 'genel-' || question."InstructorId"
                    AND topic."NormalizedName" = upper(question."Topic");
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_questions_course_topics_TopicId",
                table: "questions");

            migrationBuilder.DropTable(
                name: "course_topics");

            migrationBuilder.DropTable(
                name: "courses");

            migrationBuilder.DropIndex(
                name: "IX_questions_TopicId",
                table: "questions");

            migrationBuilder.DropColumn(
                name: "Archived",
                table: "questions");

            migrationBuilder.DropColumn(
                name: "TopicId",
                table: "questions");
        }
    }
}
