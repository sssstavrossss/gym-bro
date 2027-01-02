using System.Globalization;
using System.Text;
using System.Text.Json;

namespace GymBro.Api.Ai;

/// <summary>Why the Allow page warns about an app instead of just asking.</summary>
public enum AiDoubt
{
    None,

    /// <summary>An app we don't know, whatever it calls itself.</summary>
    Unknown,

    /// <summary>It goes back to a program on this computer, and any program there can use a known app's name.</summary>
    ThisComputer,
}

/// <summary>
/// An app that asks to be let in. Its id is a web address, and the document there says what it's called and where it
/// may go back to (a "client ID metadata document", so nothing has to be registered here first). Only the address is
/// proof of anything; the name in the document is what the app says about itself.
/// </summary>
public sealed record AiClient(string Id, string CallsItself, IReadOnlyList<string> RedirectUris)
{
    public const int IdMax = 500;

    public const int RedirectMax = 2000;

    /// <summary>The longest name a connection starts with. It leaves room for a number after it.</summary>
    private const int NameMax = 36;

    private static readonly IReadOnlyDictionary<string, string> Known = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        [ClaudeId] = "Claude",
        [ClaudeCodeId] = "Claude Code",
        [ChatGptId] = "ChatGPT",
    };

    public const string ClaudeId = "https://claude.ai/oauth/mcp-oauth-client-metadata";

    public const string ClaudeCodeId = "https://claude.ai/oauth/claude-code-client-metadata";

    public const string ChatGptId = "https://chatgpt.com/oauth/client.json";

    /// <summary>What we call it: its name when we know it, else the site it comes from, which it can't make up.</summary>
    public string Name => Known.TryGetValue(Id, out var name) ? name : Site(new Uri(Id).IdnHost);

    /// <summary>Whether an app shows our cards, going by its sign-in alone. A key says nothing about its app, and Claude Code in a terminal has no cards.</summary>
    public static bool ShowsCards(string? id) => id is not (null or ClaudeCodeId);

    /// <summary>Where its document is, or null when the id can't be such an address.</summary>
    public static Uri? Address(string? id) =>
        id is { Length: <= IdMax }
        && IsPlain(id)
        && Uri.TryCreate(id, UriKind.Absolute, out var url)
        && url.Scheme == Uri.UriSchemeHttps
        && url.IsDefaultPort
        && url.UserInfo.Length == 0
        && url.Fragment.Length == 0
        && url.AbsolutePath.Length > 1
        && url.AbsoluteUri == id
            ? url
            : null;

    /// <summary>The app its document describes, or null when the document isn't about <paramref name="id"/> or says too little.</summary>
    public static AiClient? Read(string id, string document)
    {
        try
        {
            using var json = JsonDocument.Parse(document);
            if (json.RootElement.ValueKind != JsonValueKind.Object
                || Text(json.RootElement, "client_id") != id
                || Cut(Text(json.RootElement, "client_name")) is not { Length: > 0 } name
                || !json.RootElement.TryGetProperty("redirect_uris", out var list)
                || list.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            var back = list.EnumerateArray()
                .Where(item => item.ValueKind == JsonValueKind.String)
                .Select(item => item.GetString()!)
                .ToList();
            return back.Count == 0 ? null : new AiClient(id, name, back);
        }
        // Half of a character is fine JSON, but no text.
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>
    /// Where to send the browser back to, or null when the app never said it goes there. It has to be the same
    /// address to the letter, except that a program on this computer may pick any port.
    /// </summary>
    public Uri? GoesBackTo(string? redirectUri)
    {
        if (redirectUri is not { Length: <= RedirectMax }
            || !IsPlain(redirectUri)
            || !Uri.TryCreate(redirectUri, UriKind.Absolute, out var url)
            || url.UserInfo.Length > 0
            || url.Fragment.Length > 0)
        {
            return null;
        }

        var said = IsThisComputer(url)
            ? RedirectUris.Any(item => Uri.TryCreate(item, UriKind.Absolute, out var other)
                && IsThisComputer(other)
                && other.Host == url.Host
                && other.PathAndQuery == url.PathAndQuery)
            : url.Scheme == Uri.UriSchemeHttps && RedirectUris.Contains(redirectUri, StringComparer.Ordinal);
        return said ? url : null;
    }

    public AiDoubt DoubtAbout(Uri back) =>
        !Known.ContainsKey(Id) ? AiDoubt.Unknown
        : IsThisComputer(back) ? AiDoubt.ThisComputer
        : AiDoubt.None;

    private static bool IsThisComputer(Uri url) => url.Scheme == Uri.UriSchemeHttp && url.Host is "localhost" or "127.0.0.1" or "[::1]";

    /// <summary>Printable ASCII without spaces, so an address can't look like another one.</summary>
    private static bool IsPlain(string value) => value.Length > 0 && value.All(letter => letter is > ' ' and <= '~');

    private static string? Text(JsonElement owner, string name) =>
        owner.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    /// <summary>A long one loses its start: who owns a site is at its end, and the start can say "claude.ai".</summary>
    private static string Site(string host) => host.Length <= NameMax ? host : $"…{host[^(NameMax - 1)..]}";

    /// <summary>On one line, without the marks that turn or hide text, and short enough to keep.</summary>
    private static string Cut(string? name)
    {
        var shown = string.Concat((name ?? "").EnumerateRunes()
            .Select(rune => Rune.IsControl(rune) || Rune.IsWhiteSpace(rune) ? new Rune(' ') : rune)
            .Where(rune => Rune.GetUnicodeCategory(rune) is not (UnicodeCategory.Format or UnicodeCategory.PrivateUse or UnicodeCategory.OtherNotAssigned))
            .Take(NameMax));
        return string.Join(' ', shown.Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }
}
