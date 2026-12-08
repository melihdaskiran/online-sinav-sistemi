using System.Net.Mail;
using Microsoft.AspNetCore.Identity;

namespace Exam.Api;

internal static class AccountRules
{
    private static readonly PasswordHasher<ExamUser> Hasher = new();

    public static ExamUser Create(string? email, string? name, string? role, string? password)
    {
        var normalizedEmail = NormalizeEmail(email);
        if (normalizedEmail is null || name?.Trim() is not { Length: >= 2 and <= 120 } displayName
            || displayName.Any(char.IsControl) || role is not (ExamRoles.Admin or ExamRoles.Instructor or ExamRoles.Student))
        {
            throw new ApiError(400, "Geçerli e-posta, ad ve rol girin.");
        }

        var user = new ExamUser(Guid.NewGuid().ToString("N"), normalizedEmail, displayName, role, "");
        return user with { PasswordHash = HashPassword(user, password) };
    }

    public static string? NormalizeEmail(string? input)
    {
        var email = input?.Trim().ToLowerInvariant();
        return email is { Length: <= 254 } && MailAddress.TryCreate(email, out var address)
            && address.Address == email
            ? email
            : null;
    }

    public static string HashPassword(ExamUser user, string? password)
    {
        return Hasher.HashPassword(user, ValidatePassword(password));
    }

    public static string ValidatePassword(string? password)
    {
        if (password is not { Length: >= 14 and <= 256 } || string.IsNullOrWhiteSpace(password))
        {
            throw new ApiError(400, "Parola 14–256 karakter içermelidir.");
        }
        return password;
    }

    public static bool Verify(ExamUser user, string? password) =>
        password is { Length: >= 1 and <= 256 }
        && Hasher.VerifyHashedPassword(user, user.PasswordHash, password) != PasswordVerificationResult.Failed;
}
