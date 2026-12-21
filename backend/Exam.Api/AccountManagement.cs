using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class AccountManagement(IDbContextFactory<ExamDbContext> factory, TimeProvider clock, ExamTransactionGate transactionGate)
{
    public async Task<UserView[]> ListUsersAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await db.Users.AsNoTracking()
            .OrderBy(user => user.Name).ThenBy(user => user.Email)
            .Select(user => new UserView(user.Id, user.Email, user.Name, user.Role, user.Disabled))
            .ToArrayAsync(cancellation);
    }

    public async Task<UserView> CreateUserAsync(string actorId, CreateUserRequest request, CancellationToken cancellation)
    {
        var user = AccountRules.Create(request.Email, request.Name, request.Role, request.Password);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        if (await db.Users.AnyAsync(account => account.Email == user.Email, cancellation))
        {
            throw new ApiError(409, "Bu e-posta ile kayıtlı bir kullanıcı var.");
        }

        db.Users.Add(user);
        AddAudit(db, actorId, user.Id, "account_created", clock.GetUtcNow());
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return Accounts.View(user);
    }

    public async Task<UserView> SetStatusAsync(
        string actorId, string userId, SetUserStatusRequest request, CancellationToken cancellation)
    {
        if (request.Disabled is not bool disabled)
        {
            throw new ApiError(400, "Hesap durumu belirtilmelidir.");
        }

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        var user = await FindUserAsync(db, userId, cancellation);
        if (disabled && actorId == userId)
        {
            throw new ApiError(409, "Kendi hesabınızı devre dışı bırakamazsınız.");
        }
        if (disabled && user.Role == ExamRoles.Admin && !await db.Users.AnyAsync(
                account => account.Id != userId && account.Role == ExamRoles.Admin && !account.Disabled, cancellation))
        {
            throw new ApiError(409, "En az bir yönetici hesabı etkin kalmalıdır.");
        }

        if (user.Disabled != disabled)
        {
            user.Disabled = disabled;
            AddAudit(db, actorId, userId, disabled ? "account_disabled" : "account_enabled", clock.GetUtcNow());
            // Update the account row before revoking tickets so a concurrent login cannot be missed.
            await db.SaveChangesAsync(cancellation);
            await Accounts.RevokeUserCredentialsAsync(db, userId, cancellation);
            if (disabled) await db.InstructorApiKeys.Where(key => key.InstructorId == userId).ExecuteDeleteAsync(cancellation);
        }
        await transaction.CommitAsync(cancellation);
        return Accounts.View(user);
    }

    public async Task<RecoveryCodeView> IssueRecoveryAsync(string actorId, string userId, CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireActiveAdminAsync(db, actorId, cancellation);
        var user = await FindUserAsync(db, userId, cancellation);
        if (user.Disabled)
        {
            throw new ApiError(409, "Devre dışı bir hesap için kurtarma kodu oluşturulamaz.");
        }

        var code = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var now = clock.GetUtcNow();
        var expiresAt = now.AddMinutes(15);
        await db.PasswordRecoveries.Where(recovery => recovery.UserId == userId).ExecuteDeleteAsync(cancellation);
        db.PasswordRecoveries.Add(new PasswordRecovery(userId, HashCode(code), expiresAt));
        AddAudit(db, actorId, userId, "recovery_issued", now);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return new RecoveryCodeView(code, expiresAt);
    }

    public async Task RecoverAsync(RecoverPasswordRequest request, CancellationToken cancellation)
    {
        var email = AccountRules.NormalizeEmail(request.Email);
        var code = request.Code?.Trim();
        if (email is null || code is not { Length: 43 }
            || !code.All(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_'))
        {
            throw InvalidRecovery();
        }
        AccountRules.ValidatePassword(request.NewPassword);

        await using var db = await factory.CreateDbContextAsync(cancellation);
        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        var now = clock.GetUtcNow();
        var candidate = await (from user in db.Users.AsNoTracking()
                               join recovery in db.PasswordRecoveries.AsNoTracking() on user.Id equals recovery.UserId
                               where user.Email == email && !user.Disabled && recovery.ExpiresAt > now
                               select new { User = user, recovery.CodeHash }).SingleOrDefaultAsync(cancellation);
        if (candidate is null || !CryptographicOperations.FixedTimeEquals(candidate.CodeHash, HashCode(code)))
        {
            throw InvalidRecovery();
        }

        var userId = candidate.User.Id;
        var passwordHash = AccountRules.HashPassword(candidate.User, request.NewPassword);
        await db.Users.Where(user => user.Id == userId)
            .ExecuteUpdateAsync(update => update.SetProperty(user => user.PasswordHash, passwordHash), cancellation);
        await Accounts.RevokeUserCredentialsAsync(db, userId, cancellation);
        await db.InstructorApiKeys.Where(key => key.InstructorId == userId).ExecuteDeleteAsync(cancellation);
        AddAudit(db, null, userId, "recovery_used", now);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
    }

    public async Task<AccountAuditView[]> ListAuditAsync(CancellationToken cancellation)
    {
        await using var db = await factory.CreateDbContextAsync(cancellation);
        return await (from entry in db.AccountAuditEntries.AsNoTracking()
                      join target in db.Users on entry.TargetUserId equals target.Id
                      join actor in db.Users on entry.ActorUserId equals actor.Id into actors
                      from actor in actors.DefaultIfEmpty()
                      orderby entry.At descending, entry.Id descending
                      select new AccountAuditView(entry.Id, entry.Action, entry.At,
                          actor == null ? null : actor.Name, target.Name))
            .Take(100).ToArrayAsync(cancellation);
    }

    private static async Task RequireActiveAdminAsync(ExamDbContext db, string userId, CancellationToken cancellation)
    {
        if (!await db.Users.AnyAsync(user => user.Id == userId && !user.Disabled && user.Role == ExamRoles.Admin, cancellation))
        {
            throw new ApiError(403, "Bu işlem için yetkiniz yok.");
        }
    }

    private static async Task<ExamUser> FindUserAsync(ExamDbContext db, string id, CancellationToken cancellation) =>
        await db.Users.SingleOrDefaultAsync(user => user.Id == id, cancellation)
        ?? throw new ApiError(404, "Kullanıcı bulunamadı.");

    private static void AddAudit(ExamDbContext db, string? actorId, string targetId, string action, DateTimeOffset at) =>
        db.AccountAuditEntries.Add(new AccountAuditEntry(Guid.NewGuid().ToString("N"), actorId, targetId, action, at));

    private static byte[] HashCode(string code) => SHA256.HashData(Encoding.ASCII.GetBytes(code));

    private static ApiError InvalidRecovery() => new(400, "E-posta veya kurtarma kodu geçersiz ya da kodun süresi dolmuş.");
}
