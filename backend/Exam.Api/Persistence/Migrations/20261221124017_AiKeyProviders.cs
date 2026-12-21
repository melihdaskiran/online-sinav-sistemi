using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AiKeyProviders : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "PK_instructor_api_keys",
                table: "instructor_api_keys");

            migrationBuilder.AddColumn<string>(
                name: "Provider",
                table: "instructor_api_keys",
                type: "text",
                nullable: false,
                defaultValue: "openai");

            // Every existing row belongs to OpenAI. New rows must name their provider explicitly.
            migrationBuilder.Sql("""ALTER TABLE instructor_api_keys ALTER COLUMN "Provider" DROP DEFAULT""");

            migrationBuilder.AddPrimaryKey(
                name: "PK_instructor_api_keys",
                table: "instructor_api_keys",
                columns: new[] { "InstructorId", "Provider" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""DELETE FROM instructor_api_keys WHERE "Provider" <> 'openai'""");

            migrationBuilder.DropPrimaryKey(
                name: "PK_instructor_api_keys",
                table: "instructor_api_keys");

            migrationBuilder.DropColumn(
                name: "Provider",
                table: "instructor_api_keys");

            migrationBuilder.AddPrimaryKey(
                name: "PK_instructor_api_keys",
                table: "instructor_api_keys",
                column: "InstructorId");
        }
    }
}
