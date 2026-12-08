using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ScheduledExamAccess : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ClosesAt",
                table: "exams",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "OpensAt",
                table: "exams",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ResultsPublishedAt",
                table: "exams",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "exam_assignments",
                columns: table => new
                {
                    ExamId = table.Column<string>(type: "text", nullable: false),
                    StudentId = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_assignments", x => new { x.ExamId, x.StudentId });
                    table.ForeignKey(
                        name: "FK_exam_assignments_exams_ExamId",
                        column: x => x.ExamId,
                        principalTable: "exams",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_assignments_users_StudentId",
                        column: x => x.StudentId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            // Legacy publication granted broad access without assignments. Keep attempts and make the exams private.
            migrationBuilder.Sql("""UPDATE exams SET "Published" = FALSE WHERE "Published" = TRUE;""");

            migrationBuilder.AddCheckConstraint(
                name: "CK_exams_access_window",
                table: "exams",
                sql: "(\"OpensAt\" IS NULL AND \"ClosesAt\" IS NULL) OR (\"OpensAt\" IS NOT NULL AND \"ClosesAt\" IS NOT NULL AND \"OpensAt\" < \"ClosesAt\")");

            migrationBuilder.AddCheckConstraint(
                name: "CK_exams_published_window",
                table: "exams",
                sql: "NOT \"Published\" OR (\"OpensAt\" IS NOT NULL AND \"ClosesAt\" IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "CK_exams_results_publication",
                table: "exams",
                sql: "(\"ResultsPublishedAt\" IS NULL OR \"ClosesAt\" IS NULL OR \"ResultsPublishedAt\" >= \"ClosesAt\")");

            migrationBuilder.CreateIndex(
                name: "IX_exam_assignments_StudentId",
                table: "exam_assignments",
                column: "StudentId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // An older build would expose published exams to every student after assignments are removed.
            migrationBuilder.Sql("""UPDATE exams SET "Published" = FALSE WHERE "Published" = TRUE;""");

            migrationBuilder.DropTable(
                name: "exam_assignments");

            migrationBuilder.DropCheckConstraint(
                name: "CK_exams_access_window",
                table: "exams");

            migrationBuilder.DropCheckConstraint(
                name: "CK_exams_published_window",
                table: "exams");

            migrationBuilder.DropCheckConstraint(
                name: "CK_exams_results_publication",
                table: "exams");

            migrationBuilder.DropColumn(
                name: "ClosesAt",
                table: "exams");

            migrationBuilder.DropColumn(
                name: "OpensAt",
                table: "exams");

            migrationBuilder.DropColumn(
                name: "ResultsPublishedAt",
                table: "exams");
        }
    }
}
