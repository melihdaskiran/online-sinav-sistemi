using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InstructorApiKeys : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "instructor_api_keys",
                columns: table => new
                {
                    InstructorId = table.Column<string>(type: "text", nullable: false),
                    ProtectedKey = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_instructor_api_keys", x => x.InstructorId);
                    table.ForeignKey(
                        name: "FK_instructor_api_keys_users_InstructorId",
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
                name: "instructor_api_keys");
        }
    }
}
