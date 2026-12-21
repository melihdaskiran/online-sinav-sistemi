using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class SaveApiKeyRequest
{
    public string? ApiKey { get; init; }
}

internal sealed record ApiKeyStatus(bool Configured);
internal sealed record GenerateQuestionsRequest(string? TopicId, string? Difficulty, int Count, string? Provider = null);
internal sealed record DraftInput(string? Prompt, string?[]? Options, int? CorrectIndex);
internal sealed record QuestionDraft(string Prompt, string[] Options, int CorrectIndex);
internal sealed record ImportQuestionsRequest(string? TopicId, string? Difficulty, DraftInput?[]? Questions);

internal sealed partial class CatalogService
{
    private static string RequireProvider(string? provider) => provider switch
    {
        // Keep existing API clients on OpenAI. The browser sends its Gemini default explicitly.
        null or "openai" => "openai",
        "gemini" => "gemini",
        _ => throw new ApiError(400, "Geçerli bir yapay zekâ sağlayıcısı seçin.")
    };

    private static string ProviderName(string provider) => provider == "gemini" ? "Gemini" : "OpenAI";

    private IDataProtector KeyProtector(string instructorId, string provider) =>
        dataProtection.CreateProtector(provider == "gemini" ? "Exam.Gemini.v1" : "Exam.OpenAI.v1", instructorId);

    public async Task<ApiKeyStatus> GetKeyStatusAsync(string instructorId, string? provider, CancellationToken cancellation)
    {
        var selected = RequireProvider(provider);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await RequireInstructorAsync(db, instructorId, cancellation);
        return new(await db.InstructorApiKeys.AnyAsync(item => item.InstructorId == instructorId &&
            item.Provider == selected, cancellation));
    }

    // A recovery can revoke the cookie while a key update is waiting for the transaction lock.
    private static async Task RequireKeySessionAsync(ExamDbContext db, string instructorId, string sessionId,
        CancellationToken cancellation)
    {
        if (!await db.LoginSessions.AnyAsync(s => s.Id == sessionId && s.UserId == instructorId &&
            s.ExpiresAt > DateTimeOffset.UtcNow, cancellation))
            throw new ApiError(401, "Oturum artık geçerli değil.");
    }

    public Task<ApiKeyStatus> SaveKeyAsync(string instructorId, string sessionId, string? provider, SaveApiKeyRequest request,
        CancellationToken cancellation)
    {
        var selected = RequireProvider(provider);
        var key = request.ApiKey?.Trim();
        if (key is not { Length: >= 20 and <= 512 } ||
            (selected == "openai") != key.StartsWith("sk-", StringComparison.Ordinal) ||
            !key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.'))
        {
            throw new ApiError(400, $"{ProviderName(selected)} API anahtarının biçimini kontrol edin.");
        }
        var protectedKey = KeyProtector(instructorId, selected).Protect(key);
        return WriteAsync(instructorId, async db =>
        {
            await RequireKeySessionAsync(db, instructorId, sessionId, cancellation);
            var item = await db.InstructorApiKeys.SingleOrDefaultAsync(k => k.InstructorId == instructorId &&
                k.Provider == selected, cancellation);
            if (item is null)
                db.InstructorApiKeys.Add(new InstructorApiKey
                    { InstructorId = instructorId, Provider = selected, ProtectedKey = protectedKey });
            else item.ProtectedKey = protectedKey;
            return new ApiKeyStatus(true);
        }, cancellation);
    }

    public Task<ApiKeyStatus> DeleteKeyAsync(string instructorId, string sessionId, string? provider,
        CancellationToken cancellation)
    {
        var selected = RequireProvider(provider);
        return WriteAsync(instructorId, async db =>
        {
            await RequireKeySessionAsync(db, instructorId, sessionId, cancellation);
            await db.InstructorApiKeys.Where(k => k.InstructorId == instructorId && k.Provider == selected)
                .ExecuteDeleteAsync(cancellation);
            return new ApiKeyStatus(false);
        }, cancellation);
    }

    public async Task<QuestionDraft[]> GenerateAsync(string instructorId, GenerateQuestionsRequest request,
        OpenAiQuestions openAi, GeminiQuestions gemini, CancellationToken cancellation)
    {
        var provider = RequireProvider(request.Provider);
        var providerName = ProviderName(provider);
        var topicId = RequireText(request.TopicId, "Konu kimliği", 1, 100);
        var difficulty = RequireDifficulty(request.Difficulty);
        RequireCount(request.Count);
        string course, topic, key;
        // Release database resources before waiting on the external provider.
        await using (var db = await factory.CreateDbContextAsync(cancellation))
        {
            await RequireInstructorAsync(db, instructorId, cancellation);
            var names = await (from c in db.Courses from t in c.Topics
                               where c.InstructorId == instructorId && t.Id == topicId
                               select new { Course = c.Name, Topic = t.Name }).SingleOrDefaultAsync(cancellation)
                ?? throw TopicNotFound();
            (course, topic) = (names.Course, names.Topic);
            var stored = await db.InstructorApiKeys.AsNoTracking()
                .SingleOrDefaultAsync(item => item.InstructorId == instructorId && item.Provider == provider, cancellation)
                ?? throw new ApiError(400, $"Önce {providerName} API anahtarınızı kaydedin.");
            try
            {
                key = KeyProtector(instructorId, provider).Unprotect(stored.ProtectedKey);
            }
            catch (CryptographicException)
            {
                throw new ApiError(409, $"Kayıtlı anahtar okunamadı. {providerName} API anahtarınızı tekrar kaydedin.");
            }
        }
        return provider == "gemini"
            ? await gemini.GenerateAsync(key, course, topic, difficulty, request.Count, cancellation)
            : await openAi.GenerateAsync(key, course, topic, difficulty, request.Count, cancellation);
    }

    public Task<QuestionView[]> ImportAsync(string instructorId, ImportQuestionsRequest request, CancellationToken cancellation)
    {
        var topicId = RequireText(request.TopicId, "Konu kimliği", 1, 100);
        var difficulty = RequireDifficulty(request.Difficulty);
        var drafts = ValidateBatch(request.Questions);
        return WriteAsync(instructorId, async db =>
        {
            var topic = await FindOwnedTopicAsync(db, instructorId, topicId, cancellation);
            var existing = await db.Questions.Where(q => q.InstructorId == instructorId && q.TopicId == topicId)
                .Select(q => q.Prompt).ToListAsync(cancellation);
            var prompts = existing.ToHashSet(StringComparer.OrdinalIgnoreCase);
            var duplicate = Array.FindIndex(drafts, draft => prompts.Contains(draft.Prompt));
            if (duplicate >= 0)
                throw new ApiError(409, $"Seçilen {duplicate + 1}. soru bu konuda zaten var. Metni düzenleyin veya seçimi kaldırın.");

            var questions = drafts.Select(draft => new Question(NewId(), instructorId, draft.Prompt, topic.Name,
                difficulty, draft.Options, draft.CorrectIndex) { TopicId = topic.Id }).ToArray();
            db.Questions.AddRange(questions);
            return questions.Select(View).ToArray();
        }, cancellation);
    }

    private static void RequireCount(int count)
    {
        if (count is < 1 or > 10) throw new ApiError(400, "1–10 soru seçin.");
    }

    internal static QuestionDraft[] ValidateBatch(DraftInput?[]? inputs)
    {
        RequireCount(inputs?.Length ?? 0);
        var prompts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return inputs!.Select(item =>
        {
            if (item?.Options is not { Length: 4 }) throw new ApiError(400, "Her soruda dört seçenek olmalıdır.");
            var draft = ValidateQuestion(item.Prompt, item.Options, item.CorrectIndex);
            if (!prompts.Add(draft.Prompt)) throw new ApiError(400, "Seçilen soruların metinleri farklı olmalıdır.");
            return draft;
        }).ToArray();
    }
}
