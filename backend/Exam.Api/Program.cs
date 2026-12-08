using System.Security.Claims;
using Exam.Api;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
if (string.IsNullOrWhiteSpace(builder.Configuration["urls"]) &&
    string.IsNullOrWhiteSpace(builder.Configuration["HTTP_PORTS"]) &&
    string.IsNullOrWhiteSpace(builder.Configuration["HTTPS_PORTS"]))
{
    builder.WebHost.UseUrls("http://localhost:5000");
}
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 32 * 1024);
builder.Services.AddSingleton(TimeProvider.System);
var connection = builder.Configuration.GetConnectionString("ExamDatabase");
if (string.IsNullOrWhiteSpace(connection))
{
    builder.Services.AddSingleton<IExamStore, JsonExamStore>();
}
else
{
    builder.Services.AddDbContextFactory<ExamDbContext>(options => options.UseNpgsql(connection));
    builder.Services.AddSingleton<IExamStore, PostgresExamStore>();
}
builder.Services.AddSingleton<ExamService>();
builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedProto;
});
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "online-exam-session";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
    options.Events.OnRedirectToLogin = context => Error(context.HttpContext, 401, "Giriş yapın.");
    options.Events.OnRedirectToAccessDenied = context => Error(context.HttpContext, 403, "Bu işlem için yetkiniz yok.");
});
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(ExamRoles.Admin, policy => policy.RequireRole(ExamRoles.Admin))
    .AddPolicy(ExamRoles.Instructor, policy => policy.RequireRole(ExamRoles.Instructor))
    .AddPolicy(ExamRoles.Student, policy => policy.RequireRole(ExamRoles.Student));

var app = builder.Build();
if (!string.IsNullOrWhiteSpace(connection))
{
    // Complete PostgreSQL schema migration and initial seeding before serving requests.
    _ = app.Services.GetRequiredService<IExamStore>();
}
app.UseForwardedHeaders();
app.UseStatusCodePages(async context =>
{
    var status = context.HttpContext.Response.StatusCode;
    var message = status switch
    {
        400 => "İstek biçimini kontrol edin.",
        404 => "İstenen kaynak bulunamadı.",
        405 => "Bu HTTP yöntemi desteklenmiyor.",
        413 => "İstek boyutu sınırı aşıldı.",
        415 => "İstek gövdesi JSON olmalıdır.",
        _ => "İstek tamamlanamadı."
    };
    await Error(context.HttpContext, status, message);
});
app.Use(async (context, next) =>
{
    context.Response.Headers.CacheControl = "no-store";
    if (context.Request.Path.StartsWithSegments("/api") &&
        context.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE" &&
        context.Request.Headers["X-Exam-Request"].ToString() != "1")
    {
        await Error(context, 403, "Uygulama istek başlığı eksik.");
        return;
    }

    try
    {
        await next();
    }
    catch (ApiError failure)
    {
        await Error(context, failure.StatusCode, failure.Message);
    }
});
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api");
api.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous();
api.MapPost("/auth/login", async (LoginRequest request, HttpContext context, ExamService service) =>
{
    if (service.Login(request) is not { } user)
    {
        return Results.Json(new { message = "E-posta veya parola hatalı." }, statusCode: 401);
    }

    var claims = new Claim[]
    {
        new(ClaimTypes.NameIdentifier, user.Id),
        new(ClaimTypes.Name, user.Name),
        new(ClaimTypes.Role, user.Role)
    };
    var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(identity));
    return Results.Ok(user);
}).AllowAnonymous();
api.MapGet("/auth/me", (ClaimsPrincipal user, ExamService service) =>
    service.CurrentUser(UserId(user))).RequireAuthorization();
api.MapPost("/auth/logout", async (HttpContext context) =>
{
    await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.NoContent();
}).RequireAuthorization();

api.MapGet("/users", (ExamService service) => service.ListUsers()).RequireAuthorization(ExamRoles.Admin);

var questions = api.MapGroup("/questions").RequireAuthorization(ExamRoles.Instructor);
questions.MapGet("", (ClaimsPrincipal user, ExamService service) => service.ListQuestions(UserId(user)));
questions.MapPost("", (CreateQuestionRequest request, ClaimsPrincipal user, ExamService service) =>
    service.CreateQuestion(UserId(user), request));

api.MapGet("/exams", (ClaimsPrincipal user, ExamService service) =>
    service.ListExams(UserId(user), user.FindFirstValue(ClaimTypes.Role)!)).RequireAuthorization();
api.MapPost("/exams", (CreateExamRequest request, ClaimsPrincipal user, ExamService service) =>
    service.CreateExam(UserId(user), request)).RequireAuthorization(ExamRoles.Instructor);
api.MapPatch("/exams/{examId}/publication", (string examId, PublicationRequest request, ClaimsPrincipal user, ExamService service) =>
    service.SetPublication(UserId(user), examId, request)).RequireAuthorization(ExamRoles.Instructor);
api.MapGet("/exams/{examId}/report", (string examId, ClaimsPrincipal user, ExamService service) =>
    service.GetReport(UserId(user), examId)).RequireAuthorization(ExamRoles.Instructor);
api.MapPost("/exams/{examId}/sessions", (string examId, ClaimsPrincipal user, ExamService service) =>
    service.StartSession(UserId(user), examId)).RequireAuthorization(ExamRoles.Student);

var sessions = api.MapGroup("/sessions/{sessionId}");
sessions.MapGet("", (string sessionId, ClaimsPrincipal user, ExamService service) =>
    service.GetSession(UserId(user), sessionId)).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/answers", (string sessionId, SaveAnswerRequest request, ClaimsPrincipal user, ExamService service) =>
    service.SaveAnswer(UserId(user), sessionId, request)).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/submit", (string sessionId, ClaimsPrincipal user, ExamService service) =>
    service.SubmitSession(UserId(user), sessionId)).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/events", (string sessionId, RecordEventRequest request, ClaimsPrincipal user, ExamService service) =>
{
    service.RecordEvent(UserId(user), sessionId, request);
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Student);
sessions.MapPatch("/review", (string sessionId, ReviewRequest request, ClaimsPrincipal user, ExamService service) =>
{
    service.ReviewSession(UserId(user), sessionId, request);
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Instructor);

api.MapGet("/results", (ClaimsPrincipal user, ExamService service) =>
    service.ListResults(UserId(user))).RequireAuthorization(ExamRoles.Student);

app.Run();

static string UserId(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier)!;

static Task Error(HttpContext context, int status, string message)
{
    context.Response.StatusCode = status;
    return context.Response.WriteAsJsonAsync(new { message });
}
