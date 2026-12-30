using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using GymBro.Api.Ai;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;

namespace GymBro.Api.Auth;

/// <summary>
/// Signs in a connected AI by its key, or by the short one it got by signing in (README → Connected AIs). Only the
/// MCP address asks for this scheme, and the principal has no <c>scp</c>, so a key never opens the app's own API and
/// a sign-in token never opens this.
/// </summary>
public sealed class AiKeyHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    AppDbContext db,
    IOptions<AiSignInOptions> signIn,
    AiKeyTries tries,
    TimeProvider clock)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "AiKey";

    public const string PolicyName = "AiAccess";

    private const string Bearer = "Bearer ";

    /// <summary>Set when this address has tried too many keys, so nothing was looked up.</summary>
    private TimeSpan? wait;

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        if (!header.StartsWith(Bearer, StringComparison.OrdinalIgnoreCase))
        {
            return AuthenticateResult.NoResult();
        }

        var key = header[Bearer.Length..].Trim();
        if (!AiKeys.Looks(key, AiKeys.Prefix))
        {
            return AuthenticateResult.Fail("Not a key.");
        }

        wait = tries.Wait(Context, key);
        if (wait is not null)
        {
            return AuthenticateResult.Fail("Too many keys tried from this address.");
        }

        var connection = await AiConnections.OpenAsync(db, key, clock.GetUtcNow(), Context.RequestAborted);
        tries.Tell(key, works: connection is not null);
        return connection is null
            ? AuthenticateResult.Fail("Unknown or ended key.")
            : AuthenticateResult.Success(new AuthenticationTicket(AiCaller.PrincipalFor(connection, SchemeName), SchemeName));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        if (wait is { } left)
        {
            Response.StatusCode = StatusCodes.Status429TooManyRequests;
            Response.Headers.RetryAfter = Math.Ceiling(left.TotalSeconds).ToString(CultureInfo.InvariantCulture);
            return Response.WriteAsJsonAsync(new { error = "Too many wrong keys. Try again in a minute." });
        }

        Response.StatusCode = StatusCodes.Status401Unauthorized;
        if (AiDoor.IsAt(Context, signIn.Value))
        {
            var ended = Request.Headers.Authorization.Count > 0 ? ", error=\"invalid_token\"" : "";
            Response.Headers[HeaderNames.WWWAuthenticate] = $"Bearer resource_metadata=\"{AiDoor.ResourceDocument(signIn.Value)}\"{ended}";
            return Response.WriteAsJsonAsync(new { error = "Sign in to connect to Gym Bro." });
        }

        Response.Headers[HeaderNames.WWWAuthenticate] = "Bearer realm=\"Gym Bro\"";
        return Response.WriteAsJsonAsync(new { error = "This key doesn't work or has ended. Make a new one in Gym Bro: Settings, Connected AIs." });
    }
}
