using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Exam.Api.Tests;

public sealed class GeminiQuestionsTests
{
    private const string ValidBatch = """
        {"questions":[{"prompt":"FIFO hangi yapıda kullanılır?","options":["Yığın","Kuyruk","Ağaç","Küme"],"correctIndex":1}]}
        """;

    private sealed class Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> reply) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation) =>
            reply(request);
    }

    private static Task<QuestionDraft[]> Generate(HttpClient http, string key, int count = 1) =>
        new GeminiQuestions(http).GenerateAsync(key, "Veri yapıları", "Kuyruklar", "medium", count, default);

    private static HttpResponseMessage Candidate(string payload, string finishReason = "STOP") =>
        new(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new
            {
                candidates = new[]
                {
                    new
                    {
                        finishReason,
                        content = new { parts = new[] { new { text = "Düşünce", thought = true }, new { text = payload, thought = false } } }
                    }
                }
            })
        };

    [Fact]
    public async Task UsesGoogleHeaderAndParsesOnlyFinishedNonThoughtOutput()
    {
        var key = Guid.NewGuid().ToString("N");
        using var http = new HttpClient(new Handler(async request =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
                request.RequestUri?.AbsoluteUri);
            Assert.Null(request.Headers.Authorization);
            Assert.True(request.Headers.TryGetValues("x-goog-api-key", out var keys) && keys.Single() == key);
            var body = await request.Content!.ReadAsStringAsync();
            Assert.DoesNotContain(key, body);
            using var json = JsonDocument.Parse(body);
            var config = json.RootElement.GetProperty("generationConfig");
            Assert.Equal("application/json", config.GetProperty("responseMimeType").GetString());
            var schema = config.GetProperty("responseJsonSchema").GetProperty("properties").GetProperty("questions");
            Assert.Equal(1, schema.GetProperty("minItems").GetInt32());
            Assert.Equal(1, schema.GetProperty("maxItems").GetInt32());
            using var input = JsonDocument.Parse(json.RootElement.GetProperty("contents")[0].GetProperty("parts")[0]
                .GetProperty("text").GetString()!);
            Assert.Equal("Kuyruklar", input.RootElement.GetProperty("topic").GetString());
            Assert.Equal(4, input.RootElement.EnumerateObject().Count());
            return Candidate(ValidBatch);
        }));
        var result = Assert.Single(await Generate(http, key));
        Assert.Equal(1, result.CorrectIndex);
        Assert.Equal("Kuyruk", result.Options[result.CorrectIndex]);
        Assert.False(http.DefaultRequestHeaders.Contains("x-goog-api-key"));
    }

    [Theory]
    [InlineData(400, 400)]
    [InlineData(403, 400)]
    [InlineData(429, 429)]
    [InlineData(503, 502)]
    public async Task DoesNotSendProviderErrorsOrCredentialsToTheBrowser(int upstreamStatus, int expected)
    {
        var key = Guid.NewGuid().ToString("N");
        using var http = new HttpClient(new Handler(_ => Task.FromResult(new HttpResponseMessage((HttpStatusCode)upstreamStatus)
        {
            Content = new StringContent(key)
        })));
        var error = await Assert.ThrowsAsync<ApiError>(() => Generate(http, key));
        Assert.Equal(expected, error.StatusCode);
        Assert.DoesNotContain(key, error.Message);
    }

    [Theory]
    [InlineData(ValidBatch, "SAFETY", 1)]
    [InlineData(ValidBatch, "MAX_TOKENS", 1)]
    [InlineData(ValidBatch, "STOP", 2)]
    [InlineData("""{"questions":[{"prompt":"Yanlış cevap?","options":["A","B","C","D"],"correctIndex":6}]}""", "STOP", 1)]
    [InlineData("not-json", "STOP", 1)]
    public async Task RejectsBlockedTruncatedOrInvalidDrafts(string payload, string finishReason, int count)
    {
        using var http = new HttpClient(new Handler(_ => Task.FromResult(Candidate(payload, finishReason))));
        Assert.Equal(502, (await Assert.ThrowsAsync<ApiError>(() => Generate(http, "test", count))).StatusCode);
    }
}
