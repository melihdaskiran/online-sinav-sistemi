namespace Exam.Api;

// Wait locally before using a PostgreSQL connection. PostgreSQL also coordinates the API processes.
internal sealed class ExamTransactionGate(int studentConcurrency) : IDisposable
{
    private readonly SemaphoreSlim gate = new(1);
    private readonly SemaphoreSlim studentSlots = new(studentConcurrency);
    private readonly SemaphoreSlim[] studentStripes = Enumerable.Range(0, 256).Select(_ => new SemaphoreSlim(1)).ToArray();

    public IDisposable Enter()
    {
        gate.Wait();
        return new Lease(gate);
    }

    public async Task<IDisposable> EnterAsync(CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        return new Lease(gate);
    }

    public async Task<IDisposable> EnterStudentAsync(string studentId, CancellationToken cancellation)
    {
        var stripe = studentStripes[(uint)StringComparer.Ordinal.GetHashCode(studentId) % (uint)studentStripes.Length];
        await stripe.WaitAsync(cancellation);
        try
        {
            await studentSlots.WaitAsync(cancellation);
            return new Lease(studentSlots, stripe);
        }
        catch
        {
            stripe.Release();
            throw;
        }
    }

    public void Dispose()
    {
        gate.Dispose();
        studentSlots.Dispose();
        foreach (var stripe in studentStripes) stripe.Dispose();
    }

    private sealed class Lease(SemaphoreSlim gate, SemaphoreSlim? stripe = null) : IDisposable
    {
        public void Dispose()
        {
            gate.Release();
            stripe?.Release();
        }
    }
}
