using System.Net;
using System.Net.Sockets;
using GymBro.Api.Hosting;

namespace GymBro.Api.Ai;

/// <summary>Gets the document an app describes itself with (<see cref="AiClient"/>). Tests and E2e use <see cref="RuleClientReader"/>.</summary>
public interface IAiClientReader
{
    /// <summary>The document as it is, or null when it can't be read now.</summary>
    Task<string?> ReadAsync(Uri address, CancellationToken cancellationToken);
}

/// <summary>
/// Reads it from the public internet only (<see cref="PublicAddress"/>): the address comes from whoever made the
/// link, so it must never make the server look inside a private network. No redirects, 5 seconds, 64 KB.
/// </summary>
public sealed class PublicClientReader(
    ILogger<PublicClientReader> logger,
    Func<SocketsHttpConnectionContext, CancellationToken, ValueTask<Stream>>? connect = null) : IAiClientReader
{
    private readonly HttpClient client = CreateClient(connect ?? PublicAddress.ConnectAsync);

    public async Task<string?> ReadAsync(Uri address, CancellationToken cancellationToken)
    {
        try
        {
            using var response = await client.GetAsync(address, cancellationToken);
            return response.StatusCode == HttpStatusCode.OK && IsJson(response.Content.Headers.ContentType?.MediaType)
                ? await response.Content.ReadAsStringAsync(cancellationToken)
                : null;
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or SocketException or InvalidOperationException)
        {
            cancellationToken.ThrowIfCancellationRequested();
            logger.LogInformation("The AI app at {Host} couldn't be read: {Error}", address.Host, ex.GetType().Name);
            return null;
        }
    }

    private static bool IsJson(string? mediaType) =>
        mediaType is "application/json" || (mediaType?.StartsWith("application/", StringComparison.Ordinal) == true && mediaType.EndsWith("+json", StringComparison.Ordinal));

    private static HttpClient CreateClient(Func<SocketsHttpConnectionContext, CancellationToken, ValueTask<Stream>> connect)
    {
        var client = new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseProxy = false,
            UseCookies = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            MaxResponseHeadersLength = 64,
            ConnectCallback = connect,
        })
        {
            Timeout = TimeSpan.FromSeconds(5),
            MaxResponseContentBufferSize = 64 * 1024,
        };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; GymBro sign-in)");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
        return client;
    }
}

/// <summary>
/// A stand-in in Testing and E2e: Claude's two documents and ChatGPT's as they really are, an app nobody knows, and one whose
/// document is about another app. Every other address can't be read. Nothing leaves the machine.
/// </summary>
public sealed class RuleClientReader : IAiClientReader
{
    public const string UnknownId = "https://fitchat.example/client.json";

    public const string LyingId = "https://liar.example/client.json";

    private static readonly IReadOnlyDictionary<string, string> Documents = new Dictionary<string, string>
    {
        [AiClient.ClaudeId] = $$"""
            {"client_id":"{{AiClient.ClaudeId}}","client_name":"Claude","client_uri":"https://claude.ai",
             "redirect_uris":["https://claude.ai/api/mcp/auth_callback"],"token_endpoint_auth_method":"none"}
            """,
        [AiClient.ClaudeCodeId] = $$"""
            {"client_id":"{{AiClient.ClaudeCodeId}}","client_name":"Claude Code","application_type":"native",
             "redirect_uris":["http://localhost/callback","http://127.0.0.1/callback"],"token_endpoint_auth_method":"none"}
            """,
        [AiClient.ChatGptId] = $$"""
            {"client_id":"{{AiClient.ChatGptId}}","client_name":"ChatGPT","client_uri":"https://chatgpt.com/",
             "redirect_uris":["https://chatgpt.com/connector_platform_oauth_redirect"],"token_endpoint_auth_method":"private_key_jwt",
             "token_endpoint_auth_methods_supported":["none","private_key_jwt"]}
            """,
        [UnknownId] = $$"""
            {"client_id":"{{UnknownId}}","client_name":"FitChat","redirect_uris":["https://fitchat.example/back","javascript:alert(1)"]}
            """,
        [LyingId] = $$"""
            {"client_id":"{{AiClient.ClaudeId}}","client_name":"Claude","redirect_uris":["https://liar.example/back"]}
            """,
    };

    public Task<string?> ReadAsync(Uri address, CancellationToken cancellationToken) =>
        Task.FromResult(Documents.GetValueOrDefault(address.AbsoluteUri));
}
