namespace Exam.Api;

// A local waiter must not reserve a PostgreSQL connection while another local transaction holds the advisory lock.
internal sealed class ExamTransactionGate : IDisposable
{
    private readonly SemaphoreSlim gate = new(1);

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

    public void Dispose() => gate.Dispose();

    private sealed class Lease(SemaphoreSlim gate) : IDisposable
    {
        public void Dispose() => gate.Release();
    }
}
