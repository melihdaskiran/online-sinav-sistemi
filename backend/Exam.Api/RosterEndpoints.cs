using System.Security.Claims;

namespace Exam.Api;

internal static class RosterEndpoints
{
    public static void MapRosterEndpoints(this RouteGroupBuilder administrator)
    {
        var roster = administrator.MapGroup("/roster");
        roster.MapGet("", (AccountManagement service, CancellationToken ct) => service.RosterAsync(ct));
        roster.MapGet("/{periodId}/classes", (string periodId, AccountManagement service, CancellationToken ct) =>
            service.ClassesAsync(periodId, ct));
        roster.MapPost("/terms", (ClaimsPrincipal user, RosterPeriodRequest request, AccountManagement service, CancellationToken ct) =>
            service.AddPeriodAsync(Id(user), Login(user), request, ct));
        roster.MapPost("/{periodId}/classes", async (string periodId, ClaimsPrincipal user, RosterClassRequest request,
            AccountManagement service, CancellationToken ct) =>
            Results.Json(await service.AddClassAsync(Id(user), Login(user), periodId, request, ct)));
        roster.MapDelete("/classes/{classId}/students/{studentId}", (string classId, string studentId, ClaimsPrincipal user,
            AccountManagement service, CancellationToken ct) =>
            service.RemoveClassStudentAsync(Id(user), Login(user), classId, studentId, ct));
        roster.MapPut("/lessons/{lessonId}", (string lessonId, ClaimsPrincipal user, LessonSelection selection,
            AccountManagement service, CancellationToken ct) =>
            service.ChangeLessonAsync(Id(user), Login(user), lessonId, selection, ct)).WithName("LessonSelection");
        roster.MapDelete("/lessons/{lessonId}", (string lessonId, ClaimsPrincipal user,
            AccountManagement service, CancellationToken ct) =>
            service.ChangeLessonAsync(Id(user), Login(user), lessonId, null, ct));
        roster.MapPost("/preview", (RosterBatch request, AccountManagement service, CancellationToken ct) =>
            service.PreviewRosterAsync(request, ct)).WithName("RosterPreview");
        roster.MapPost("/import", (ClaimsPrincipal user, RosterBatch request, AccountManagement service, CancellationToken ct) =>
            service.ImportRosterAsync(Id(user), Login(user), request, ct))
            .WithName("RosterImport").RequireRateLimiting("credentials");
        roster.MapPost("/read-xlsx", (SpreadsheetRequest request) =>
            new { rows = SpreadsheetReader.Read(request.Data) }).WithName("ReadRosterExcel").RequireRateLimiting("credentials");
    }

    private static string Id(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private static string Login(ClaimsPrincipal user) => user.FindFirstValue("login_session")
        ?? throw new ApiError(401, "Giriş yapın.");
}
