using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PersistentLoginSessions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "login_sessions",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    UserId = table.Column<string>(type: "text", nullable: false),
                    ExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_login_sessions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_login_sessions_users_UserId",
                        column: x => x.UserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_login_sessions_ExpiresAt",
                table: "login_sessions",
                column: "ExpiresAt");

            migrationBuilder.CreateIndex(
                name: "IX_login_sessions_UserId",
                table: "login_sessions",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "login_sessions");
        }
    }
}
