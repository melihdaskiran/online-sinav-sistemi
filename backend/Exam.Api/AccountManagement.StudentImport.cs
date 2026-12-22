using Microsoft.EntityFrameworkCore;

namespace Exam.Api;

internal sealed class BulkStudentImportRequest
{
    public BulkStudentRow?[]? Students { get; init; }
}

internal sealed class BulkStudentRow
{
    public string? Name { get; init; }
    public string? Email { get; init; }
    public string? Password { get; init; }
}

internal sealed record BulkStudentImportView(int CreatedCount);

internal sealed partial class AccountManagement
{
    public async Task<BulkStudentImportView> ImportStudentsAsync(
        string actorId, string loginId, BulkStudentImportRequest request, CancellationToken cancellation)
    {
        if (request.Students is not { Length: >= 1 and <= 100 } students)
        {
            throw new ApiError(400, "Tek seferde 1 ile 100 öğrenci ekleyin.");
        }

        var rowsByEmail = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < students.Length; index++)
        {
            var row = students[index];
            var rowNumber = index + 1;
            if (row is null || row.Name?.Trim() is not { Length: >= 2 and <= 120 } name || name.Any(char.IsControl))
            {
                throw new ApiError(400, $"{rowNumber}. satırda 2–120 karakterlik bir ad soyad girin.");
            }
            if (AccountRules.NormalizeEmail(row.Email) is not { } email)
            {
                throw new ApiError(400, $"{rowNumber}. satırda geçerli bir e-posta girin.");
            }
            if (row.Password is not { Length: >= 14 and <= 256 } password ||
                string.IsNullOrWhiteSpace(password) || password.Contains('\n') || password.Contains('\r'))
            {
                throw new ApiError(400, $"{rowNumber}. satırda 14–256 karakterlik, tek satırlık bir parola girin.");
            }
            if (!rowsByEmail.TryAdd(email, rowNumber))
            {
                throw new ApiError(400, $"{rowNumber}. satırdaki e-posta {rowsByEmail[email]}. satırda da bulunuyor.");
            }
        }

        var emails = rowsByEmail.Keys.ToArray();
        await using var db = await factory.CreateDbContextAsync(cancellation);
        await RequireAdminSessionAsync(db, actorId, loginId, cancellation);
        await RejectRegisteredStudentsAsync(db, emails, rowsByEmail, cancellation);

        // Password hashing can take time for a batch. Keep it outside the database write lock.
        var accounts = students.Select(row =>
        {
            cancellation.ThrowIfCancellationRequested();
            return AccountRules.Create(row!.Email, row.Name, ExamRoles.Student, row.Password);
        }).ToArray();

        using var lease = await transactionGate.EnterAsync(cancellation);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await db.Database.ExecuteSqlRawAsync(PostgresExamStore.TransactionLock, cancellation);
        await RequireAdminSessionAsync(db, actorId, loginId, cancellation);
        await RejectRegisteredStudentsAsync(db, emails, rowsByEmail, cancellation);

        var now = clock.GetUtcNow();
        db.Users.AddRange(accounts);
        foreach (var account in accounts)
        {
            AddAudit(db, actorId, account.Id, "account_created", now);
        }
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        return new BulkStudentImportView(accounts.Length);
    }

    private static async Task RejectRegisteredStudentsAsync(
        ExamDbContext db, string[] emails, Dictionary<string, int> rowsByEmail, CancellationToken cancellation)
    {
        // AccountRules canonicalizes e-mails for every account before it is stored.
        var registered = await db.Users.AsNoTracking().Where(user => emails.Contains(user.Email))
            .Select(user => user.Email).ToArrayAsync(cancellation);
        if (registered.Length > 0)
        {
            var rowNumber = registered.Min(email => rowsByEmail[email]);
            throw new ApiError(409, $"{rowNumber}. satırdaki e-posta ile kayıtlı bir hesap var.");
        }
    }
}
