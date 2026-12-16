using System.Net;

namespace Exam.Api;

internal sealed class CredentialSource
{
    internal const string ClientAddressHeader = "X-Exam-Client-IP";
    private readonly IPAddress? trustedProxy;

    public CredentialSource(string? proxyAddress)
    {
        if (string.IsNullOrWhiteSpace(proxyAddress))
        {
            return;
        }

        if (!IPAddress.TryParse(proxyAddress, out var address) || !IPAddress.IsLoopback(Normalize(address)))
        {
            throw new InvalidOperationException("ExamSecurity:TrustedClientProxy tek bir loopback IP adresi olmalıdır.");
        }

        trustedProxy = Normalize(address);
    }

    public string PartitionKey(HttpContext context)
    {
        var remote = context.Connection.RemoteIpAddress;
        var peer = remote is null ? null : Normalize(remote);
        if (trustedProxy is not null && trustedProxy.Equals(peer)
            && context.Request.Headers.TryGetValue(ClientAddressHeader, out var reported)
            && reported.Count == 1 && reported[0] is { Length: <= 64 } value
            && IPAddress.TryParse(value, out var client))
        {
            return Normalize(client).ToString();
        }

        return peer?.ToString() ?? "unknown";
    }

    private static IPAddress Normalize(IPAddress address) => address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address;
}
