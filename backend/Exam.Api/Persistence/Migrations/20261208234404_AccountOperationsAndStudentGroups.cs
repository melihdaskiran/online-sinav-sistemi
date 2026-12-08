using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AccountOperationsAndStudentGroups : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "Disabled",
                table: "users",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "account_audit_entries",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    ActorUserId = table.Column<string>(type: "text", nullable: true),
                    TargetUserId = table.Column<string>(type: "text", nullable: false),
                    Action = table.Column<string>(type: "text", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_account_audit_entries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_account_audit_entries_users_ActorUserId",
                        column: x => x.ActorUserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_account_audit_entries_users_TargetUserId",
                        column: x => x.TargetUserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "password_recoveries",
                columns: table => new
                {
                    UserId = table.Column<string>(type: "text", nullable: false),
                    CodeHash = table.Column<byte[]>(type: "bytea", nullable: false),
                    ExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_password_recoveries", x => x.UserId);
                    table.CheckConstraint("CK_password_recoveries_hash_size", "octet_length(\"CodeHash\") = 32");
                    table.ForeignKey(
                        name: "FK_password_recoveries_users_UserId",
                        column: x => x.UserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "student_groups",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    InstructorId = table.Column<string>(type: "text", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NormalizedName = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_student_groups", x => x.Id);
                    table.ForeignKey(
                        name: "FK_student_groups_users_InstructorId",
                        column: x => x.InstructorId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "student_group_members",
                columns: table => new
                {
                    GroupId = table.Column<string>(type: "text", nullable: false),
                    StudentId = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_student_group_members", x => new { x.GroupId, x.StudentId });
                    table.ForeignKey(
                        name: "FK_student_group_members_student_groups_GroupId",
                        column: x => x.GroupId,
                        principalTable: "student_groups",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_student_group_members_users_StudentId",
                        column: x => x.StudentId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_account_audit_entries_ActorUserId",
                table: "account_audit_entries",
                column: "ActorUserId");

            migrationBuilder.CreateIndex(
                name: "IX_account_audit_entries_At",
                table: "account_audit_entries",
                column: "At");

            migrationBuilder.CreateIndex(
                name: "IX_account_audit_entries_TargetUserId",
                table: "account_audit_entries",
                column: "TargetUserId");

            migrationBuilder.CreateIndex(
                name: "IX_student_group_members_StudentId",
                table: "student_group_members",
                column: "StudentId");

            migrationBuilder.CreateIndex(
                name: "IX_student_groups_InstructorId_NormalizedName",
                table: "student_groups",
                columns: new[] { "InstructorId", "NormalizedName" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "account_audit_entries");

            migrationBuilder.DropTable(
                name: "password_recoveries");

            migrationBuilder.DropTable(
                name: "student_group_members");

            migrationBuilder.DropTable(
                name: "student_groups");

            migrationBuilder.DropColumn(
                name: "Disabled",
                table: "users");
        }
    }
}
