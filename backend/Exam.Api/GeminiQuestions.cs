namespace Exam.Api;

internal sealed class GeminiQuestions(HttpClient http)
{
    private const string Endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";

    private sealed record Response(Candidate?[]? Candidates);
    private sealed record Candidate(string? FinishReason, Content? Content);
    private sealed record Content(Part?[]? Parts);
    private sealed record Part(string? Text, bool Thought);

    public async Task<QuestionDraft[]> GenerateAsync(string key, string course, string topic, string difficulty,
        int count, CancellationToken cancellation)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, Endpoint);
        request.Headers.Add("x-goog-api-key", key);
        request.Content = JsonContent.Create(new
        {
            systemInstruction = new { parts = new[] { new { text = AiQuestionFormat.Instructions } } },
            contents = new[] { new { role = "user", parts = new[] { new { text = AiQuestionFormat.Input(course, topic, difficulty, count) } } } },
            generationConfig = new
            {
                maxOutputTokens = 400 + count * 600,
                responseMimeType = "application/json",
                responseJsonSchema = AiQuestionFormat.Schema(count)
            }
        });
        return await AiQuestionFormat.SendAsync<Response>(http, request, "Gemini", count, ExtractText, cancellation);
    }

    private static string? ExtractText(Response? result)
    {
        if (result?.Candidates is not [{ FinishReason: "STOP", Content.Parts: not null } candidate]) return null;
        return string.Concat(candidate.Content.Parts.Where(part => part is { Thought: false }).Select(part => part!.Text));
    }
}
