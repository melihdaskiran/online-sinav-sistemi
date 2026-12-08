namespace Exam.Api;

internal sealed record PasswordRecovery(string UserId, byte[] CodeHash, DateTimeOffset ExpiresAt);

internal sealed record AccountAuditEntry(string Id, string? ActorUserId, string TargetUserId, string Action, DateTimeOffset At);

internal sealed record AccountAuditView(string Id, string Action, DateTimeOffset At, string? ActorName, string TargetName);

internal sealed record SetUserStatusRequest(bool? Disabled);

internal sealed record RecoveryCodeView(string Code, DateTimeOffset ExpiresAt);

internal sealed record RecoverPasswordRequest(string? Email, string? Code, string? NewPassword);
