using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AnswerDrafts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "DraftOptionIndex",
                table: "exam_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DraftQuestionId",
                table: "exam_sessions",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "DraftVersion",
                table: "exam_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "CK_exam_sessions_answer_draft",
                table: "exam_sessions",
                sql: """
                    ("DraftQuestionId" IS NULL AND "DraftOptionIndex" IS NULL AND "DraftVersion" IS NULL)
                    OR ("DraftQuestionId" IS NOT NULL AND char_length("DraftQuestionId") BETWEEN 1 AND 100
                        AND "DraftOptionIndex" IS NOT NULL AND "DraftOptionIndex" BETWEEN 0 AND 5
                        AND "DraftVersion" IS NOT NULL AND "DraftVersion" > 0)
                    """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_exam_sessions_answer_draft",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "DraftOptionIndex",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "DraftQuestionId",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "DraftVersion",
                table: "exam_sessions");
        }
    }
}
