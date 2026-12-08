using System.Text.Json;

namespace Exam.Api;

internal sealed class ExamStore
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true
    };

    private readonly Lock gate = new();
    private readonly string filePath;
    private readonly TimeProvider clock;
    private ExamState state;

    public ExamStore(IConfiguration configuration, IHostEnvironment environment, TimeProvider clock)
    {
        this.clock = clock;
        var configuredPath = configuration["ExamStore:Path"] ?? "data/demo-state.json";
        filePath = Path.GetFullPath(configuredPath, environment.ContentRootPath);
        state = File.Exists(filePath)
            ? JsonSerializer.Deserialize<ExamState>(File.ReadAllBytes(filePath), JsonOptions)
                ?? throw new InvalidDataException("Demo verisi okunamadı.")
            : DemoData.Create();
    }

    public TResult Read<TResult>(Func<ExamState, TResult> query)
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            if (state.Sessions.Any(session => IsExpired(session, now)))
            {
                var working = CopyState();
                CompleteExpired(working, now);
                Save(working);
                state = working;
            }
            return query(state);
        }
    }

    public TResult Write<TResult>(Func<ExamState, DateTimeOffset, TResult> change)
    {
        lock (gate)
        {
            // Operate on a copy so a validation or disk failure cannot leave memory ahead of disk.
            var now = clock.GetUtcNow();
            var working = CopyState();
            CompleteExpired(working, now);
            var result = change(working, now);
            Save(working);
            state = working;
            return result;
        }
    }

    private ExamState CopyState() => JsonSerializer.Deserialize<ExamState>(
        JsonSerializer.SerializeToUtf8Bytes(state, JsonOptions), JsonOptions)!;

    private static bool IsExpired(ExamSession session, DateTimeOffset now) =>
        session.Status == "active" && now >= session.Deadline;

    private static void CompleteExpired(ExamState working, DateTimeOffset now)
    {
        foreach (var session in working.Sessions.Where(session => IsExpired(session, now)))
        {
            session.Status = "expired";
            session.CompletedAt = session.Deadline;
        }
    }

    private void Save(ExamState updated)
    {
        var directory = Path.GetDirectoryName(filePath)!;
        Directory.CreateDirectory(directory);
        var temporaryPath = Path.Combine(directory, $".{Path.GetFileName(filePath)}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = File.Open(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, updated, JsonOptions);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temporaryPath, filePath, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporaryPath))
            {
                File.Delete(temporaryPath);
            }
        }
    }
}
