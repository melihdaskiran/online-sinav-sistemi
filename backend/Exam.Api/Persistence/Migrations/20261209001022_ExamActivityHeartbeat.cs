using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ExamActivityHeartbeat : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LastActivityAt",
                table: "exam_sessions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "LastActivityLoginId",
                table: "exam_sessions",
                type: "text",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "CK_exam_sessions_activity_pair",
                table: "exam_sessions",
                sql: "(\"LastActivityLoginId\" IS NULL) = (\"LastActivityAt\" IS NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_exam_sessions_activity_pair",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "LastActivityAt",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "LastActivityLoginId",
                table: "exam_sessions");
        }
    }
}
