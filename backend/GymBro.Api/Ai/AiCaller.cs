using System.Security.Claims;
using GymBro.Api.Auth;
using GymBro.Api.Data;
using ModelContextProtocol.Server;

namespace GymBro.Api.Ai;

/// <summary>
/// Who is asking in this request, and what it may see. <see cref="AiGate"/> reads it from the key's principal before
/// a tool runs; until then it may see nothing. A tool says which days it looked at, for "What it did".
/// </summary>
public sealed class AiCaller
{
    public const string ConnectionClaim = "ai_connection";

    private const string RightClaim = "ai_right";

    private const string ClientClaim = "ai_client";

    private IReadOnlySet<string> rights = new HashSet<string>();

    public string UserId { get; private set; } = "";

    public Guid ConnectionId { get; private set; }

    public DateOnly? From { get; private set; }

    public DateOnly? To { get; private set; }

    /// <summary>How the person says yes to a change in the app that asks.</summary>
    public AiYes Yes { get; private set; }

    /// <summary>The tool this call belongs under in "What it did", when it's another than the one called.</summary>
    public string? Did { get; private set; }

    /// <summary>Whether this call belongs in "What it did". It doesn't when it was a card seeing how things stand.</summary>
    public bool Counts { get; private set; } = true;

    public static ClaimsPrincipal PrincipalFor(AiConnection connection, string scheme) => new(new ClaimsIdentity(
        [
            new Claim("oid", connection.UserId),
            new Claim(ConnectionClaim, connection.Id.ToString()),
            .. connection.Rights.Select(right => new Claim(RightClaim, right)),
            .. connection.ClientId is { } client ? [new Claim(ClientClaim, client)] : Array.Empty<Claim>(),
        ],
        scheme));

    public void SignIn(ClaimsPrincipal principal, McpServer request)
    {
        UserId = ClaimsReader.ObjectId(principal) ?? throw new InvalidOperationException("An AI's key names no person.");
        ConnectionId = Guid.Parse(principal.FindFirstValue(ConnectionClaim) ?? throw new InvalidOperationException("Not an AI's key."));
        rights = principal.FindAll(RightClaim).Select(claim => claim.Value).ToHashSet();
        Yes = YesIn(principal, request);
    }

    /// <summary>
    /// How the person says yes in the app that sends this request. One sign-in can serve several apps: Claude Code uses
    /// the one made in Claude. So an app without cards is asked through its own window, where it says it has one. Its
    /// name decides nothing: several apps share one, and anything can send it.
    /// </summary>
    public static AiYes YesIn(ClaimsPrincipal? principal, McpServer request) =>
        !AiClient.ShowsCards(principal?.FindFirstValue(ClientClaim)) ? AiYes.InWords
        : !AiCards.AreDrawnBy(request.ClientCapabilities) && AiQuestion.IsPossible(request) ? AiYes.InApp
        : AiYes.OnCard;

    public bool MaySee(string right) => rights.Contains(right);

    public void LookedAt(DateOnly from, DateOnly to) => (From, To) = (from, to);

    public void ChangedNothing() => Counts = false;

    /// <summary>Goes on as another tool, which is the one "What it did" names.</summary>
    public void GoesOnAs(string tool) => (Did, Counts) = (tool, true);

    /// <summary>What to tell the AI, by how the person says yes.</summary>
    public string ByYes(string inWords, string onCard, string inApp) => Yes switch
    {
        AiYes.OnCard => onCard,
        AiYes.InApp => inApp,
        _ => inWords,
    };
}
