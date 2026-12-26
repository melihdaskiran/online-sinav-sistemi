using System.Globalization;
using System.Net;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Exam.Api;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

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
    throw new InvalidOperationException("ConnectionStrings:ExamDatabase PostgreSQL bağlantısı gereklidir.");
}
var allowLocalHttp = builder.Configuration.GetValue<bool>("ExamSecurity:AllowInsecureHttp");
var originSetting = builder.Configuration["ExamSecurity:PublicOrigin"];
if (!Uri.TryCreate(originSetting, UriKind.Absolute, out var publicUrl)
    || publicUrl.AbsolutePath != "/" || publicUrl.Query.Length != 0 || publicUrl.Fragment.Length != 0
    || publicUrl.UserInfo.Length != 0
    || (publicUrl.Scheme != "https" && !(allowLocalHttp && publicUrl.IsLoopback && publicUrl.Scheme == "http")))
{
    throw new InvalidOperationException("ExamSecurity:PublicOrigin, uygulamanın HTTPS adresi olmalıdır. Yerel geliştirmede loopback HTTP kullanılabilir.");
}
var publicOrigin = publicUrl.GetLeftPart(UriPartial.Authority);
var localHttp = publicUrl.Scheme == "http";
var keyPath = builder.Configuration["ExamSecurity:DataProtectionKeyPath"];
if (string.IsNullOrWhiteSpace(keyPath))
{
    throw new InvalidOperationException("ExamSecurity:DataProtectionKeyPath özel bir anahtar dizini olmalıdır.");
}
var databaseSettings = new NpgsqlConnectionStringBuilder(connection);
if (!databaseSettings.ShouldSerialize("Maximum Pool Size"))
{
    databaseSettings.MaxPoolSize = 16;
}
builder.Services.AddPooledDbContextFactory<ExamDbContext>(options => options.UseNpgsql(databaseSettings.ConnectionString));
builder.Services.AddSingleton(_ => new ExamTransactionGate(Math.Clamp(databaseSettings.MaxPoolSize / 2, 1, 8)));
builder.Services.AddSingleton<IExamStore, PostgresExamStore>();
builder.Services.AddSingleton<ExamService>();
builder.Services.AddSingleton<CatalogService>();
AddQuestionProvider<OpenAiQuestions>(builder.Services);
AddQuestionProvider<GeminiQuestions>(builder.Services);
builder.Services.AddSingleton<Accounts>();
builder.Services.AddHostedService<ExpiredLoginCleanup>();
builder.Services.AddSingleton(ExamRetentionPolicy.Read(builder.Configuration));
builder.Services.AddHostedService<ExamRetention>();
builder.Services.AddSingleton<AccountManagement>();
builder.Services.AddSingleton<StudentGroups>();
builder.Services.AddSingleton<ExamSessionActivity>();
builder.Services.AddSignalR(options => options.MaximumReceiveMessageSize = 2048);
builder.Services.AddSingleton<ExamLiveUpdates>();
builder.Services.AddHostedService<ExamLiveUpdates>(services => services.GetRequiredService<ExamLiveUpdates>());
var directoryPath = Path.GetFullPath(keyPath);
const UnixFileMode privateDirectory = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute;
var keyDirectory = OperatingSystem.IsWindows()
    ? Directory.CreateDirectory(directoryPath)
    : Directory.CreateDirectory(directoryPath, privateDirectory);
if (!OperatingSystem.IsWindows() && (File.GetUnixFileMode(keyDirectory.FullName) & ~privateDirectory) != 0)
{
    throw new InvalidOperationException("Data Protection anahtar dizinine yalnızca uygulama kullanıcısı erişebilmelidir.");
}
builder.Services.AddDataProtection()
    .SetApplicationName("OnlineSinavSistemi")
    .PersistKeysToFileSystem(keyDirectory);
var credentialSource = new CredentialSource(builder.Configuration["ExamSecurity:TrustedClientProxy"]);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = (context, _) =>
    {
        TimeSpan? retryAfter = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var delay) ? delay : null;
        return new ValueTask(Error(context.HttpContext, 429, "Çok fazla istek. Biraz bekleyip tekrar deneyin.", retryAfter));
    };
    options.AddPolicy("credentials", context => RateLimitPartition.GetFixedWindowLimiter(
        credentialSource.PartitionKey(context),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    options.AddPolicy("ai-questions", context => RateLimitPartition.GetFixedWindowLimiter(
        UserId(context.User),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    options.AddPolicy("exam-heartbeat", context => RateLimitPartition.GetFixedWindowLimiter(
        context.User.FindFirstValue("login_session") ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 18, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedProto;
});
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = localHttp ? "online-exam-local" : "__Host-online-exam";
    options.Cookie.Path = "/";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = localHttp ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
    options.Events.OnValidatePrincipal = async context =>
    {
        var principal = context.Principal;
        var id = principal?.FindFirstValue("login_session");
        var userId = principal?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (id is null || userId is null || await context.HttpContext.RequestServices.GetRequiredService<Accounts>()
            .ValidateAsync(id, userId, context.HttpContext.RequestAborted) is not { } current)
        {
            context.RejectPrincipal();
            return;
        }
        context.ReplacePrincipal(Principal(current, id));
    };
    options.Events.OnRedirectToLogin = context => Error(context.HttpContext, 401, "Giriş yapın.");
    options.Events.OnRedirectToAccessDenied = context => Error(context.HttpContext, 403, "Bu işlem için yetkiniz yok.");
});
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(ExamRoles.Admin, policy => policy.RequireRole(ExamRoles.Admin))
    .AddPolicy(ExamRoles.Instructor, policy => policy.RequireRole(ExamRoles.Instructor))
    .AddPolicy(ExamRoles.Student, policy => policy.RequireRole(ExamRoles.Student));

var app = builder.Build();
_ = app.Services.GetRequiredService<IExamStore>();
app.UseForwardedHeaders();
app.UseExceptionHandler(error => error.Run(context => Error(context, 500, "Sunucu işlemi tamamlayamadı.")));
app.UseRouting();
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
    if (localHttp && context.Connection.RemoteIpAddress is { } remote && !IPAddress.IsLoopback(remote))
    {
        await Error(context, 403, "Yerel HTTP yalnızca bu bilgisayardan kullanılabilir.");
        return;
    }
    context.Response.Headers.XContentTypeOptions = "nosniff";
    var origin = context.Request.Headers.Origin;
    var changesState = context.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE";
    var liveEndpoint = context.Request.Path.StartsWithSegments("/api/live-exams");
    if (context.Request.Path.StartsWithSegments("/api") &&
        (changesState && context.Request.Headers["X-Exam-Request"].ToString() != "1"
            || (changesState || liveEndpoint) && origin.Count > 0 &&
                !string.Equals(origin.ToString(), publicOrigin, StringComparison.OrdinalIgnoreCase)))
    {
        await Error(context, 403, "İstek kaynağı doğrulanamadı.");
        return;
    }

    try
    {
        await next();
    }
    catch (ApiError failure)
    {
        await Error(context, failure.StatusCode, failure.Message, failure.RetryAfter);
    }
});
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.Use(async (context, next) =>
{
    if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size)
    {
        var endpoint = context.GetEndpoint()?.Metadata.GetMetadata<IEndpointNameMetadata>()?.EndpointName;
        if (endpoint is "ImportStudents" or "RosterPreview" or "RosterImport" or "LessonSelection")
            size.MaxRequestBodySize = 512 * 1024;
        if (endpoint == "ReadRosterExcel") size.MaxRequestBodySize = 1536 * 1024;
    }
    await next();
});

app.MapHub<ExamLiveHub>("/api/live-exams", options =>
{
    options.Transports = HttpTransportType.LongPolling;
    options.CloseOnAuthenticationExpiration = true;
    options.LongPolling.PollTimeout = TimeSpan.FromSeconds(20);
}).RequireAuthorization(ExamRoles.Instructor);

var api = app.MapGroup("/api");
api.MapGet("/health", async (Accounts accounts, CancellationToken cancellation) =>
    await accounts.CanConnectAsync(cancellation) ? Results.Ok(new { status = "ok" })
        : Results.Json(new { status = "unavailable" }, statusCode: 503)).AllowAnonymous();
api.MapPost("/auth/login", async (LoginRequest request, HttpContext context, Accounts accounts) =>
{
    if (await accounts.LoginAsync(request, context.RequestAborted) is not { } result)
    {
        return Results.Json(new { message = "E-posta veya parola hatalı." }, statusCode: 401);
    }

    if (context.User.FindFirstValue("login_session") is { } previous)
    {
        await accounts.RevokeAsync(previous, UserId(context.User), context.RequestAborted);
    }
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
        Principal(result.User, result.Session.Id), new AuthenticationProperties { ExpiresUtc = result.Session.ExpiresAt });
    return Results.Ok(result.User);
}).AllowAnonymous().RequireRateLimiting("credentials");
api.MapGet("/auth/me", (ClaimsPrincipal user) => new UserView(
    UserId(user), user.FindFirstValue(ClaimTypes.Email)!, user.FindFirstValue(ClaimTypes.Name)!,
    user.FindFirstValue(ClaimTypes.Role)!, false)).RequireAuthorization();
api.MapPost("/auth/logout", async (HttpContext context, Accounts accounts) =>
{
    await accounts.RevokeAsync(context.User.FindFirstValue("login_session")!, UserId(context.User), context.RequestAborted);
    await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.NoContent();
}).RequireAuthorization();
api.MapPost("/auth/password", async (ChangePasswordRequest request, HttpContext context, Accounts accounts) =>
{
    await accounts.ChangePasswordAsync(UserId(context.User), request, context.RequestAborted);
    await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.NoContent();
}).RequireAuthorization().RequireRateLimiting("credentials");

api.MapPost("/auth/recover", async (RecoverPasswordRequest request, AccountManagement accounts, CancellationToken cancellation) =>
{
    await accounts.RecoverAsync(request, cancellation);
    return Results.NoContent();
}).AllowAnonymous().RequireRateLimiting("credentials");

var administrator = api.MapGroup("").RequireAuthorization(ExamRoles.Admin);
administrator.MapRosterEndpoints();
administrator.MapGet("/users", (AccountManagement accounts, CancellationToken cancellation) =>
    accounts.ListUsersAsync(cancellation));
administrator.MapPost("/users", async (ClaimsPrincipal actor, CreateUserRequest request, AccountManagement accounts, CancellationToken cancellation) =>
    Results.Json(await accounts.CreateUserAsync(UserId(actor), request, cancellation), statusCode: 201));
administrator.MapGet("/users/{userId}/instructor-links", (string userId, ClaimsPrincipal actor,
    AccountManagement accounts, CancellationToken cancellation) =>
    accounts.GetInstructorLinksAsync(UserId(actor), LoginId(actor), userId, cancellation));
administrator.MapPut("/users/{userId}/instructor-links/institutions", (string userId, ClaimsPrincipal actor,
    SetInstructorInstitutionsRequest request, AccountManagement accounts, CancellationToken cancellation) =>
    accounts.SetInstructorInstitutionsAsync(UserId(actor), LoginId(actor), userId, request, cancellation));
administrator.MapPost("/users/students/bulk", async (ClaimsPrincipal actor, BulkStudentImportRequest request,
    AccountManagement accounts, CancellationToken cancellation) =>
    Results.Json(await accounts.ImportStudentsAsync(UserId(actor), LoginId(actor), request, cancellation), statusCode: 201))
    .WithName("ImportStudents").RequireRateLimiting("credentials");
administrator.MapPatch("/users/{userId}/status", (string userId, ClaimsPrincipal actor, SetUserStatusRequest request, AccountManagement accounts, CancellationToken cancellation) =>
    accounts.SetStatusAsync(UserId(actor), userId, request, cancellation));
administrator.MapPost("/users/{userId}/password-recovery", (string userId, ClaimsPrincipal actor, AccountManagement accounts, CancellationToken cancellation) =>
    accounts.IssueRecoveryAsync(UserId(actor), userId, cancellation));
administrator.MapGet("/audit", (AccountManagement accounts, CancellationToken cancellation) =>
    accounts.ListAuditAsync(cancellation));

var groups = api.MapGroup("/groups").RequireAuthorization(ExamRoles.Instructor);
groups.MapGet("", (ClaimsPrincipal instructor, StudentGroups service, CancellationToken cancellation) =>
    service.ListAsync(UserId(instructor), cancellation));
groups.MapPost("", async (ClaimsPrincipal instructor, CreateStudentGroupRequest request, StudentGroups service, CancellationToken cancellation) =>
    Results.Json(await service.CreateAsync(UserId(instructor), request, cancellation), statusCode: 201));
groups.MapPut("/{groupId}/students", (string groupId, ClaimsPrincipal instructor, ReplaceGroupStudentsRequest request, StudentGroups service, CancellationToken cancellation) =>
    service.ReplaceStudentsAsync(UserId(instructor), groupId, request, cancellation));

var courses = api.MapGroup("/courses").RequireAuthorization(ExamRoles.Instructor);
courses.MapGet("", (ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.ListCoursesAsync(UserId(user), cancellation));
courses.MapPost("", async (CatalogNameRequest request, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    Results.Json(await catalog.SaveCourseAsync(UserId(user), null, request, cancellation), statusCode: 201));
courses.MapPatch("/{courseId}", (string courseId, CatalogNameRequest request, ClaimsPrincipal user,
    CatalogService catalog, CancellationToken cancellation) => catalog.SaveCourseAsync(UserId(user), courseId, request, cancellation));
courses.MapPost("/{courseId}/topics", async (string courseId, CatalogNameRequest request, ClaimsPrincipal user,
    CatalogService catalog, CancellationToken cancellation) =>
    Results.Json(await catalog.SaveTopicAsync(UserId(user), courseId, null, request, cancellation), statusCode: 201));
courses.MapPatch("/{courseId}/topics/{topicId}", (string courseId, string topicId, CatalogNameRequest request,
    ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.SaveTopicAsync(UserId(user), courseId, topicId, request, cancellation));

var questions = api.MapGroup("/questions").RequireAuthorization(ExamRoles.Instructor);
var ai = questions.MapGroup("/ai").AddEndpointFilter((context, next) =>
{
    // Another tab may have replaced the shared login cookie since this screen opened.
    if (context.HttpContext.Request.Headers["X-Exam-User"].ToString() != UserId(context.HttpContext.User))
        throw new ApiError(409, "Açık hesap değişti. Sayfayı yenileyip hesabınızı kontrol edin.");
    return next(context);
});
ai.MapGet("/key", (string? provider, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.GetKeyStatusAsync(UserId(user), provider, cancellation));
ai.MapPut("/key", (string? provider, SaveApiKeyRequest request, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.SaveKeyAsync(UserId(user), user.FindFirstValue("login_session")!, provider, request, cancellation));
ai.MapDelete("/key", (string? provider, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.DeleteKeyAsync(UserId(user), user.FindFirstValue("login_session")!, provider, cancellation));
ai.MapPost("/generate", (GenerateQuestionsRequest request, ClaimsPrincipal user, CatalogService catalog,
    OpenAiQuestions openAi, GeminiQuestions gemini, CancellationToken cancellation) =>
    catalog.GenerateAsync(UserId(user), request, openAi, gemini, cancellation)).RequireRateLimiting("ai-questions");
ai.MapPost("/import", (ImportQuestionsRequest request, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.ImportAsync(UserId(user), request, cancellation));
questions.MapGet("", (ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.ListQuestionsAsync(UserId(user), cancellation));
questions.MapPost("", (CreateQuestionRequest request, ClaimsPrincipal user, CatalogService catalog, CancellationToken cancellation) =>
    catalog.SaveQuestionAsync(UserId(user), null, request, cancellation));
questions.MapPut("/{questionId}", (string questionId, CreateQuestionRequest request, ClaimsPrincipal user,
    CatalogService catalog, CancellationToken cancellation) => catalog.SaveQuestionAsync(UserId(user), questionId, request, cancellation));
questions.MapPatch("/{questionId}/archive", (string questionId, QuestionArchiveRequest request, ClaimsPrincipal user,
    CatalogService catalog, CancellationToken cancellation) => catalog.ArchiveQuestionAsync(UserId(user), questionId, request, cancellation));

api.MapGet("/exams", (ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.ListExamsAsync(UserId(user), user.FindFirstValue(ClaimTypes.Role)!, cancellation)).RequireAuthorization();
api.MapPost("/exams", (CreateExamRequest request, ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.CreateExamAsync(UserId(user), request, cancellation)).RequireAuthorization(ExamRoles.Instructor);
api.MapPatch("/exams/{examId}/publication", (string examId, PublicationRequest request, ClaimsPrincipal user, ExamService service) =>
    service.SetPublication(UserId(user), examId, request)).RequireAuthorization(ExamRoles.Instructor);
api.MapPatch("/exams/{examId}/access", (string examId, ExamAccessRequest request, ClaimsPrincipal user, ExamService service) =>
    service.SetAccess(UserId(user), examId, request)).RequireAuthorization(ExamRoles.Instructor);
api.MapPatch("/exams/{examId}/results-publication", (string examId, ClaimsPrincipal user, ExamService service, ExamLiveUpdates live) =>
{
    var exam = service.PublishResults(UserId(user), examId);
    live.Publish(exam.Id);
    return exam;
}).RequireAuthorization(ExamRoles.Instructor);
api.MapGet("/exams/{examId}/report", (string examId, ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.GetReportAsync(UserId(user), LoginId(user), examId, cancellation)).RequireAuthorization(ExamRoles.Instructor);
api.MapGet("/exams/{examId}/report/summary", (string examId, ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.GetReportSummaryAsync(UserId(user), examId, cancellation)).RequireAuthorization(ExamRoles.Instructor);
api.MapGet("/exams/{examId}/report.csv", async (string examId, ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    Results.File(ExamReportCsv.Create(await service.GetReportSummaryAsync(UserId(user), examId, cancellation)),
        "text/csv; charset=utf-8", "sinav-raporu.csv")).RequireAuthorization(ExamRoles.Instructor);
api.MapPost("/exams/{examId}/sessions", async (string examId, ClaimsPrincipal user, ExamService service,
    ExamLiveUpdates live, CancellationToken cancellation) =>
{
    var session = await service.StartSessionAsync(UserId(user), examId, cancellation);
    live.Publish(session.ExamId);
    return session;
}).RequireAuthorization(ExamRoles.Student);

var sessions = api.MapGroup("/sessions/{sessionId}");
sessions.MapGet("", (string sessionId, ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.GetSessionAsync(UserId(user), sessionId, cancellation)).RequireAuthorization(ExamRoles.Student);
sessions.MapPut("/answer-draft", (string sessionId, SaveAnswerDraftRequest request, ClaimsPrincipal user,
    ExamService service, CancellationToken cancellation) =>
    service.SaveAnswerDraftAsync(UserId(user), sessionId, request, cancellation)).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/answers", async (string sessionId, SaveAnswerRequest request, ClaimsPrincipal user,
    ExamService service, ExamLiveUpdates live, CancellationToken cancellation) =>
{
    var (session, completed) = await service.SaveAnswerAsync(UserId(user), sessionId, request, cancellation);
    if (completed)
    {
        live.Publish(session.ExamId);
    }
    return session;
}).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/submit", async (string sessionId, ClaimsPrincipal user, ExamService service, ExamLiveUpdates live, CancellationToken cancellation) =>
{
    var session = await service.SubmitSessionAsync(UserId(user), sessionId, cancellation);
    live.Publish(session.ExamId);
    return session;
}).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/events", async (string sessionId, RecordEventRequest request, ClaimsPrincipal user, ExamService service,
    ExamLiveUpdates live, CancellationToken cancellation) =>
{
    if (await service.RecordEventAsync(UserId(user), sessionId, request, cancellation) is { } examId)
    {
        live.Publish(examId);
    }
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Student);
sessions.MapPost("/heartbeat", async (string sessionId, ClaimsPrincipal user, ExamSessionActivity activity,
    ExamLiveUpdates live, CancellationToken cancellation) =>
{
    var loginId = user.FindFirstValue("login_session");
    if (loginId is null)
    {
        return Results.Unauthorized();
    }
    if (await activity.RecordAsync(UserId(user), loginId, sessionId, cancellation) is { } examId)
    {
        live.Publish(examId);
    }
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Student).RequireRateLimiting("exam-heartbeat");
sessions.MapPatch("/review", async (string sessionId, ReviewRequest request, ClaimsPrincipal user, ExamService service,
    ExamLiveUpdates live, CancellationToken cancellation) =>
{
    if (await service.ReviewSessionAsync(UserId(user), LoginId(user), sessionId, request, cancellation) is { } examId)
    {
        live.Publish(examId);
    }
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Instructor);
sessions.MapPost("/cancel", async (string sessionId, ClaimsPrincipal user, ExamService service,
    ExamLiveUpdates live, CancellationToken cancellation) =>
{
    var loginId = user.FindFirstValue("login_session") ?? throw new ApiError(401, "Giriş yapın.");
    if (await service.CancelSessionAsync(UserId(user), loginId, sessionId, cancellation) is { } examId)
    {
        live.Publish(examId);
    }
    return Results.NoContent();
}).RequireAuthorization(ExamRoles.Instructor);

api.MapGet("/results", (ClaimsPrincipal user, ExamService service, CancellationToken cancellation) =>
    service.ListResultsAsync(UserId(user), cancellation)).RequireAuthorization(ExamRoles.Student);

app.Run();

static ClaimsPrincipal Principal(UserView user, string sessionId) => new(new ClaimsIdentity(
[
    new(ClaimTypes.NameIdentifier, user.Id),
    new(ClaimTypes.Name, user.Name),
    new(ClaimTypes.Email, user.Email),
    new(ClaimTypes.Role, user.Role),
    new("login_session", sessionId)
], CookieAuthenticationDefaults.AuthenticationScheme));

static void AddQuestionProvider<T>(IServiceCollection services) where T : class =>
    services.AddHttpClient<T>(client =>
    {
        client.Timeout = TimeSpan.FromSeconds(25);
        client.MaxResponseContentBufferSize = 256 * 1024;
    }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        .RemoveAllLoggers();

static string UserId(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier)!;
static string LoginId(ClaimsPrincipal user) => user.FindFirstValue("login_session") ?? throw new ApiError(401, "Giriş yapın.");

static Task Error(HttpContext context, int status, string message, TimeSpan? retryAfter = null)
{
    context.Response.StatusCode = status;
    if (status == StatusCodes.Status429TooManyRequests && retryAfter is { } wait && wait > TimeSpan.Zero)
    {
        var seconds = Math.Ceiling(wait.TotalSeconds).ToString(CultureInfo.InvariantCulture);
        context.Response.Headers.RetryAfter = seconds;
        message = $"Çok fazla deneme yapıldı. Yaklaşık {seconds} saniye sonra tekrar deneyin.";
    }
    return context.Response.WriteAsJsonAsync(new { message });
}
