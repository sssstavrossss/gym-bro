using System.Security.Claims;
using GymBro.Api.Auth;
using GymBro.Api.Data;

namespace GymBro.Api.Ai;

/// <summary>
/// Who is asking in this request, and what it may see. <see cref="AiGate"/> reads it from the key's principal before
/// a tool runs; until then it may see nothing. A tool says which days it looked at, for "What it did".
/// </summary>
public sealed class AiCaller
{
    public const string ConnectionClaim = "ai_connection";

    private const string RightClaim = "ai_right";

    private IReadOnlySet<string> rights = new HashSet<string>();

    public string UserId { get; private set; } = "";

    public Guid ConnectionId { get; private set; }

    public DateOnly? From { get; private set; }

    public DateOnly? To { get; private set; }

    public static ClaimsPrincipal PrincipalFor(AiConnection connection, string scheme) => new(new ClaimsIdentity(
        [
            new Claim("oid", connection.UserId),
            new Claim(ConnectionClaim, connection.Id.ToString()),
            .. connection.Rights.Select(right => new Claim(RightClaim, right)),
        ],
        scheme));

    public void SignIn(ClaimsPrincipal principal)
    {
        UserId = ClaimsReader.ObjectId(principal) ?? throw new InvalidOperationException("An AI's key names no person.");
        ConnectionId = Guid.Parse(principal.FindFirstValue(ConnectionClaim) ?? throw new InvalidOperationException("Not an AI's key."));
        rights = principal.FindAll(RightClaim).Select(claim => claim.Value).ToHashSet();
    }

    public bool MaySee(string right) => rights.Contains(right);

    public void LookedAt(DateOnly from, DateOnly to) => (From, To) = (from, to);
}
