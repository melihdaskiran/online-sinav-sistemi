using System.Net;
using Microsoft.AspNetCore.Http;

namespace Exam.Api.Tests;

public sealed class CredentialSourceTests
{
    [Theory]
    [InlineData(null, "127.0.0.1", "127.0.0.1")]
    [InlineData("127.0.0.1", "127.0.0.2", "127.0.0.2")]
    [InlineData("127.0.0.1", "192.0.2.5", "192.0.2.5")]
    [InlineData("127.0.0.1", "127.0.0.1", "198.51.100.8")]
    [InlineData("127.0.0.1", "::ffff:127.0.0.1", "198.51.100.8")]
    [InlineData("::1", "::1", "198.51.100.8")]
    public void UsesClientAddressOnlyFromTheConfiguredLocalProxy(string? proxy, string peer, string expected)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(peer);
        context.Request.Headers[CredentialSource.ClientAddressHeader] = "::ffff:198.51.100.8";
        context.Request.Headers["X-Forwarded-For"] = "203.0.113.9";

        Assert.Equal(expected, new CredentialSource(proxy).PartitionKey(context));
    }

    [Theory]
    [InlineData("198.51.100.8, 203.0.113.9")]
    [InlineData("not-an-address")]
    [InlineData("")]
    public void FallsBackToPeerForAnInvalidReportedAddress(string reported)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Request.Headers[CredentialSource.ClientAddressHeader] = reported;

        Assert.Equal("127.0.0.1", new CredentialSource("127.0.0.1").PartitionKey(context));
    }

    [Fact]
    public void FallsBackToPeerWhenTheDedicatedHeaderIsMissingOrRepeated()
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Request.Headers["X-Forwarded-For"] = "198.51.100.8";
        var source = new CredentialSource("127.0.0.1");

        Assert.Equal("127.0.0.1", source.PartitionKey(context));

        context.Request.Headers[CredentialSource.ClientAddressHeader] = new[] { "198.51.100.8", "203.0.113.9" };
        Assert.Equal("127.0.0.1", source.PartitionKey(context));
    }

    [Theory]
    [InlineData("0.0.0.0")]
    [InlineData("192.0.2.1")]
    [InlineData("127.0.0.0/8")]
    [InlineData("localhost")]
    public void RejectsANonLoopbackOrNonLiteralConfiguredProxy(string configured)
    {
        Assert.Throws<InvalidOperationException>(() => new CredentialSource(configured));
    }
}
