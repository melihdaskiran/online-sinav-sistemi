using System.Net;
using System.Text;
using System.Text.Json;

namespace Exam.Api.Tests;

public sealed class OpenAiQuestionsTests
{
    private static readonly string[] Options = ["Kuyruk", "Yığın", "Ağaç", "Çizge"];
    private static readonly DraftInput Draft = new("Hangi veri yapısı FIFO kullanır?", Options, 0);

    private sealed class Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> reply) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation) =>
            reply(request);
    }

    private static HttpResponseMessage Response(string body, HttpStatusCode code = HttpStatusCode.OK) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static string Wrap(string payload, string status = "completed", string type = "output_text") =>
        JsonSerializer.Serialize(new
        {
            status,
            output = new[] { new { type = "message", content = new[] { new { type, text = payload } } } }
        });

    private static Task<QuestionDraft[]> Generate(HttpClient http, string key = "test", int count = 1) =>
        new OpenAiQuestions(http).GenerateAsync(key, "Veri yapıları", "Kuyruklar", "medium", count, default);

    [Fact]
    public async Task PostsOnlyGenerationParametersWithPerRequestKeyAndExactSchema()
    {
        var key = Guid.NewGuid().ToString("N");
        using var http = new HttpClient(new Handler(async request =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://api.openai.com/v1/responses", request.RequestUri?.AbsoluteUri);
            Assert.Equal("Bearer", request.Headers.Authorization?.Scheme);
            Assert.True(request.Headers.Authorization?.Parameter == key);
            var body = await request.Content!.ReadAsStringAsync();
            Assert.DoesNotContain(key, body);
            using var json = JsonDocument.Parse(body);
            var root = json.RootElement;
            Assert.False(root.GetProperty("store").GetBoolean());
            Assert.Equal("gpt-5.4-mini", root.GetProperty("model").GetString());
            using var input = JsonDocument.Parse(root.GetProperty("input").GetString()!);
            Assert.Equal(4, input.RootElement.EnumerateObject().Count());
            Assert.Equal("Kuyruklar", input.RootElement.GetProperty("topic").GetString());
            Assert.Equal("Veri yapıları", input.RootElement.GetProperty("course").GetString());
            Assert.Equal("medium", input.RootElement.GetProperty("difficulty").GetString());
            Assert.Equal(1, input.RootElement.GetProperty("count").GetInt32());
            var format = root.GetProperty("text").GetProperty("format");
            Assert.True(format.GetProperty("strict").GetBoolean());
            var schema = format.GetProperty("schema").GetProperty("properties").GetProperty("questions");
            Assert.Equal(1, schema.GetProperty("minItems").GetInt32());
            Assert.Equal(1, schema.GetProperty("maxItems").GetInt32());
            return Response(Wrap(JsonSerializer.Serialize(new { questions = new[] { Draft } }, JsonSerializerOptions.Web)));
        }));
        var draft = Assert.Single(await Generate(http, key));
        Assert.Equal(Draft.Prompt, draft.Prompt);
        Assert.Equal(Options, draft.Options);
        Assert.Equal(0, draft.CorrectIndex);
        Assert.Null(http.DefaultRequestHeaders.Authorization);
    }

    [Theory]
    [InlineData(401, 400)]
    [InlineData(403, 400)]
    [InlineData(429, 429)]
    [InlineData(503, 502)]
    [InlineData(307, 502)]
    public async Task NeverReflectsProviderErrors(int upstream, int expected)
    {
        var key = Guid.NewGuid().ToString("N");
        using var http = new HttpClient(new Handler(_ => Task.FromResult(Response(key, (HttpStatusCode)upstream))));
        var failure = await Assert.ThrowsAsync<ApiError>(() => Generate(http, key));
        Assert.Equal(expected, failure.StatusCode);
        Assert.DoesNotContain(key, failure.Message);
    }

    [Fact]
    public async Task RejectsIncompleteRefusedMalformedOrWrongSizeResponses()
    {
        var valid = JsonSerializer.Serialize(new { questions = new[] { Draft } });
        foreach (var body in new[] { "!", "{}", Wrap("!"), Wrap(valid, "incomplete"), Wrap(valid, type: "refusal"),
                 Wrap("""{"questions":[null]}"""), Wrap("""{"questions":[]}"""),
                 Wrap(JsonSerializer.Serialize(new { questions = new[] { Draft, Draft with { Prompt = "Başka soru?" } } })) })
        {
            using var http = new HttpClient(new Handler(_ => Task.FromResult(Response(body))));
            var failure = await Assert.ThrowsAsync<ApiError>(() => Generate(http));
            Assert.Equal(502, failure.StatusCode);
        }
    }

    [Fact]
    public async Task MapsNetworkFailureAndTimeoutWithoutRetry()
    {
        using var timeout = new HttpClient(new Handler(_ => throw new TaskCanceledException()));
        using var offline = new HttpClient(new Handler(_ => throw new HttpRequestException()));
        Assert.Equal(504, (await Assert.ThrowsAsync<ApiError>(() => Generate(timeout))).StatusCode);
        Assert.Equal(502, (await Assert.ThrowsAsync<ApiError>(() => Generate(offline))).StatusCode);
    }

    [Fact]
    public void BatchChecksBoundsDuplicatesAndAllEditedFields()
    {
        DraftInput?[][] invalid =
        [
            [], [null], [Draft, Draft with { Prompt = " " + Draft.Prompt + " " }],
            [Draft with { CorrectIndex = null }], [Draft with { CorrectIndex = 4 }],
            [Draft with { Prompt = "  " }], [Draft with { Options = ["a", "b", "C", " c "] }],
            [Draft with { Options = ["a", "b"] }], [Draft with { Options = ["a", "b", null, "d"] }],
            [Draft with { Options = ["a", "b", "c", new string('d', 201)] }]
        ];
        foreach (var batch in invalid)
            Assert.Equal(400, Assert.Throws<ApiError>(() => CatalogService.ValidateBatch(batch)).StatusCode);

        var eleven = Enumerable.Range(1, 11).Select(i => Draft with { Prompt = $"Soru {i}?" }).ToArray();
        Assert.Equal(10, CatalogService.ValidateBatch(eleven[..10]).Length);
        Assert.Throws<ApiError>(() => CatalogService.ValidateBatch(eleven));
    }
}
