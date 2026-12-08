using System.Text.Json;

namespace Exam.Api;

internal static class ExamStateFile
{
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true
    };

    public static string ResolvePath(IConfiguration configuration, IHostEnvironment environment) =>
        Path.GetFullPath(configuration["ExamStore:Path"] ?? "data/demo-state.json", environment.ContentRootPath);

    public static ExamState Read(string path) =>
        JsonSerializer.Deserialize<ExamState>(File.ReadAllBytes(path), JsonOptions)
        ?? throw new InvalidDataException("Demo verisi okunamadı.");
}
