using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Exam.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class SharedAcademicClasses : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "academic_periods",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    Institution = table.Column<string>(type: "text", nullable: false),
                    Term = table.Column<string>(type: "text", nullable: false),
                    InstitutionKey = table.Column<string>(type: "text", nullable: false),
                    TermKey = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_academic_periods", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "school_classes",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    PeriodId = table.Column<string>(type: "text", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NameKey = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_school_classes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_school_classes_academic_periods_PeriodId",
                        column: x => x.PeriodId,
                        principalTable: "academic_periods",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "class_members",
                columns: table => new
                {
                    ClassId = table.Column<string>(type: "text", nullable: false),
                    StudentId = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_class_members", x => new { x.ClassId, x.StudentId });
                    table.ForeignKey(
                        name: "FK_class_members_school_classes_ClassId",
                        column: x => x.ClassId,
                        principalTable: "school_classes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_class_members_users_StudentId",
                        column: x => x.StudentId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "teaching_assignments",
                columns: table => new
                {
                    Id = table.Column<string>(type: "text", nullable: false),
                    ClassId = table.Column<string>(type: "text", nullable: false),
                    InstructorId = table.Column<string>(type: "text", nullable: false),
                    Course = table.Column<string>(type: "text", nullable: false),
                    CourseKey = table.Column<string>(type: "text", nullable: false),
                    AllStudents = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_teaching_assignments", x => x.Id);
                    table.ForeignKey(
                        name: "FK_teaching_assignments_school_classes_ClassId",
                        column: x => x.ClassId,
                        principalTable: "school_classes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_teaching_assignments_users_InstructorId",
                        column: x => x.InstructorId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "lesson_members",
                columns: table => new
                {
                    AssignmentId = table.Column<string>(type: "text", nullable: false),
                    StudentId = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_lesson_members", x => new { x.AssignmentId, x.StudentId });
                    table.ForeignKey(
                        name: "FK_lesson_members_teaching_assignments_AssignmentId",
                        column: x => x.AssignmentId,
                        principalTable: "teaching_assignments",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_lesson_members_users_StudentId",
                        column: x => x.StudentId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_academic_periods_InstitutionKey_TermKey",
                table: "academic_periods",
                columns: new[] { "InstitutionKey", "TermKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_class_members_StudentId",
                table: "class_members",
                column: "StudentId");

            migrationBuilder.CreateIndex(
                name: "IX_lesson_members_StudentId",
                table: "lesson_members",
                column: "StudentId");

            migrationBuilder.CreateIndex(
                name: "IX_school_classes_PeriodId_NameKey",
                table: "school_classes",
                columns: new[] { "PeriodId", "NameKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_teaching_assignments_ClassId",
                table: "teaching_assignments",
                column: "ClassId");

            migrationBuilder.CreateIndex(
                name: "IX_teaching_assignments_InstructorId_ClassId_CourseKey",
                table: "teaching_assignments",
                columns: new[] { "InstructorId", "ClassId", "CourseKey" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "class_members");

            migrationBuilder.DropTable(
                name: "lesson_members");

            migrationBuilder.DropTable(
                name: "teaching_assignments");

            migrationBuilder.DropTable(
                name: "school_classes");

            migrationBuilder.DropTable(
                name: "academic_periods");
        }
    }
}
