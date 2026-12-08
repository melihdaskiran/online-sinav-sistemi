using System.Text.Json;

namespace Exam.Api;

internal sealed class JsonExamStore : IExamStore
{
    private readonly Lock gate = new();
    private readonly string filePath;
    private readonly TimeProvider clock;
    private ExamState state;

    public JsonExamStore(IConfiguration configuration, IHostEnvironment environment, TimeProvider clock)
    {
        this.clock = clock;
        filePath = ExamStateFile.ResolvePath(configuration, environment);
        state = File.Exists(filePath) ? ExamStateFile.Read(filePath) : DemoData.Create();
    }

    public TResult Read<TResult>(Func<ExamState, TResult> query)
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            if (state.Sessions.Any(session => SessionExpiry.IsExpired(session, now)))
            {
                var working = CopyState();
                SessionExpiry.Complete(working, now);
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
            SessionExpiry.Complete(working, now);
            var result = change(working, now);
            Save(working);
            state = working;
            return result;
        }
    }

    private ExamState CopyState() => JsonSerializer.Deserialize<ExamState>(
        JsonSerializer.SerializeToUtf8Bytes(state, ExamStateFile.JsonOptions), ExamStateFile.JsonOptions)!;

    private void Save(ExamState updated)
    {
        var directory = Path.GetDirectoryName(filePath)!;
        Directory.CreateDirectory(directory);
        var temporaryPath = Path.Combine(directory, $".{Path.GetFileName(filePath)}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = File.Open(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, updated, ExamStateFile.JsonOptions);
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
