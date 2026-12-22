using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InstructorAffiliationsAndReviewDecisions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ReviewOutcome",
                table: "exam_sessions",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReviewReason",
                table: "exam_sessions",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ReviewedAt",
                table: "exam_sessions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "instructor_affiliations",
                columns: table => new
                {
                    InstructorId = table.Column<string>(type: "text", nullable: false),
                    Institution = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_instructor_affiliations", x => new { x.InstructorId, x.Institution });
                    table.ForeignKey(
                        name: "FK_instructor_affiliations_users_InstructorId",
                        column: x => x.InstructorId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "instructor_affiliations");

            migrationBuilder.DropColumn(
                name: "ReviewOutcome",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "ReviewReason",
                table: "exam_sessions");

            migrationBuilder.DropColumn(
                name: "ReviewedAt",
                table: "exam_sessions");
        }
    }
}
