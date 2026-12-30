using System.Net;
using System.Net.Sockets;
using System.Text;
using GymBro.Api.Ai;
using Microsoft.Extensions.Logging.Abstractions;

namespace GymBro.Api.Tests;

/// <summary>Reading the document at an address a stranger chose, against a real server on this machine.</summary>
public sealed class AiClientReaderTests
{
    private const string Document = """{"client_id":"x"}""";

    [Fact]
    public async Task A_document_comes_back_as_it_is()
    {
        using var site = new Site(Answer("200 OK", "application/json", Document));
        Assert.Equal(Document, await ReadAsync(site));
    }

    [Fact]
    public async Task The_real_one_never_calls_this_machine()
    {
        using var site = new Site(Answer("200 OK", "application/json", Document));
        var reader = new PublicClientReader(NullLogger<PublicClientReader>.Instance);
        Assert.Null(await reader.ReadAsync(site.Address, CancellationToken.None));
        Assert.Null(await reader.ReadAsync(new Uri($"http://localhost:{site.Address.Port}/client.json"), CancellationToken.None));
        Assert.Equal(0, site.Calls);
    }

    [Fact]
    public async Task It_doesnt_follow_to_another_address()
    {
        using var other = new Site(Answer("200 OK", "application/json", Document));
        using var site = new Site($"HTTP/1.1 302 Found\r\nLocation: {other.Address}\r\nContent-Length: 0\r\n\r\n");
        Assert.Null(await ReadAsync(site));
        Assert.Equal(1, site.Calls);
        Assert.Equal(0, other.Calls);
    }

    [Theory]
    [InlineData("200 OK", "text/html", 10)]
    [InlineData("404 Not Found", "application/json", 10)]
    [InlineData("200 OK", "application/json", 64 * 1024 + 1)]
    public async Task What_isnt_a_small_document_is_left_alone(string status, string type, int length)
    {
        using var site = new Site(Answer(status, type, new string(' ', length)));
        Assert.Null(await ReadAsync(site));
        Assert.Equal(1, site.Calls);
    }

    [Fact]
    public async Task A_site_that_never_answers_is_given_up_on()
    {
        using var site = new Site(null);
        Assert.Null(await ReadAsync(site).WaitAsync(TimeSpan.FromSeconds(20)));
        Assert.Equal(1, site.Calls);
    }

    /// <summary>With the guard on the address out of the way, so the rest can be tried on this machine.</summary>
    private static Task<string?> ReadAsync(Site site) =>
        new PublicClientReader(NullLogger<PublicClientReader>.Instance, async (context, cancellationToken) =>
        {
            var socket = new Socket(SocketType.Stream, ProtocolType.Tcp);
            await socket.ConnectAsync(context.DnsEndPoint, cancellationToken);
            return new NetworkStream(socket, ownsSocket: true);
        }).ReadAsync(site.Address, CancellationToken.None);

    private static string Answer(string status, string type, string body) =>
        $"HTTP/1.1 {status}\r\nContent-Type: {type}\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n{body}";

    /// <summary>Gives every caller the same answer, or none.</summary>
    private sealed class Site : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
        private readonly List<TcpClient> _callers = [];

        public Site(string? answer)
        {
            _listener.Start();
            _ = ServeAsync(answer);
        }

        public int Calls => _callers.Count;

        public Uri Address => new($"http://127.0.0.1:{((IPEndPoint)_listener.LocalEndpoint).Port}/client.json");

        private async Task ServeAsync(string? answer)
        {
            while (true)
            {
                var caller = await _listener.AcceptTcpClientAsync();
                _callers.Add(caller);
                if (answer is null)
                {
                    continue;
                }

                var stream = caller.GetStream();
                await stream.ReadAtLeastAsync(new byte[1024], 1);
                await stream.WriteAsync(Encoding.ASCII.GetBytes(answer));
            }
        }

        public void Dispose()
        {
            _listener.Dispose();
            _callers.ForEach(caller => caller.Dispose());
        }
    }
}
