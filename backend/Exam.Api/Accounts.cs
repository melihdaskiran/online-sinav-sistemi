using System.Security.Cryptography;
using System.Threading.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class Accounts(IDbContextFactory<ExamDbContext> factory, TimeProvider clock) : IDisposable
{
    // Equalize the password-hash work for valid-looking emails that do not exist.
    private static readonly ExamUser UnknownAccount = AccountRules.Create(
        "unknown@invalid.invalid", "Unknown account", ExamRoles.Student, Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));

    private readonly PartitionedRateLimiter<string> credentialAttempts = PartitionedRateLimiter.Create<string, string>(
        key => RateLimitPartition.GetFixedWindowLimiter(key,
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 8, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    public void Dispose() => credentialAttempts.Dispose();

    private RateLimitLease AcquireAttempt(string key)
    {
        var lease = credentialAttempts.AttemptAcquire(key);
        if (lease.IsAcquired)
        {
            return lease;
        }
        lease.Dispose();
        throw new ApiError(429, "Çok fazla deneme. Biraz bekleyip tekrar deneyin.");
    }

    public async Task<(UserView User, LoginSession Session)?> LoginAsync(LoginRequest request, CancellationToken cancellation)
    {
        var email = AccountRules.NormalizeEmail(request.Email);
        if (email is null || request.Password is not { Length: >= 1 and <= 256 })
        {
            return null;
        }

        using var attempt = AcquireAttempt(email);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        var account = await db.Users.AsNoTracking().SingleOrDefaultAsync(user => user.Email == email, cancellation);
        var valid = AccountRules.Verify(account ?? UnknownAccount, request.Password);
        if (!valid || account is null)
        {
            return null;
        }

        // Serialize password rotation with ticket issuance. A password verified in an old snapshot
        // must not allow a login after credentials have changed.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        if (!await db.Users.AnyAsync(user => user.Id == account.Id && user.PasswordHash == account.PasswordHash, cancellation))
        {
            return null;
        }

        var now = clock.GetUtcNow();
        await db.LoginSessions.Where(session => session.ExpiresAt <= now).ExecuteDeleteAsync(cancellation);
        var session = new LoginSession(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)), account.Id, now.AddHours(8));
        db.LoginSessions.Add(session);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return (View(account), session);
    }

    public async Task<UserView?> ValidateAsync(string id, string userId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        var now = clock.GetUtcNow();
        return await (from session in db.LoginSessions
                      join user in db.Users on session.UserId equals user.Id
                      where session.Id == id && session.UserId == userId && session.ExpiresAt > now
                      select new UserView(user.Id, user.Email, user.Name, user.Role))
            .SingleOrDefaultAsync(cancellation);
    }

    public async Task RevokeAsync(string id, string userId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await db.LoginSessions.Where(session => session.Id == id && session.UserId == userId)
            .ExecuteDeleteAsync(cancellation);
    }

    public async Task ChangePasswordAsync(string userId, ChangePasswordRequest request, CancellationToken cancellation)
    {
        using var attempt = AcquireAttempt(userId);
        await using var db = await factory.CreateDbContextAsync(cancellation);
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(account => account.Id == userId, cancellation);
        if (user is null || !AccountRules.Verify(user, request.CurrentPassword))
        {
            throw new ApiError(400, "Mevcut parola hatalı.");
        }
        var newHash = AccountRules.HashPassword(user, request.NewPassword);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        var changed = await db.Users.Where(account => account.Id == userId && account.PasswordHash == user.PasswordHash)
            .ExecuteUpdateAsync(update => update.SetProperty(account => account.PasswordHash, newHash), cancellation);
        if (changed != 1)
        {
            throw new ApiError(409, "Parola değişti. Yeniden oturum açın.");
        }
        await db.LoginSessions.Where(session => session.UserId == userId).ExecuteDeleteAsync(cancellation);
        await transaction.CommitAsync(cancellation);
    }

    public async Task<bool> CanConnectAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await db.Database.CanConnectAsync(cancellation);
    }

    public static UserView View(ExamUser user) => new(user.Id, user.Email, user.Name, user.Role);
}
