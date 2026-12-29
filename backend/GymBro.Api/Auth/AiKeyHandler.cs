using System.Security.Claims;
using System.Text.Encodings.Web;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;

namespace GymBro.Api.Auth;

/// <summary>
/// Signs in a connected AI by its key (README → Connected AIs). Only the MCP address asks for this scheme, and the
/// principal has no <c>scp</c>, so a key never opens the app's own API and a sign-in token never opens this.
/// </summary>
public sealed class AiKeyHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    AppDbContext db,
    TimeProvider clock)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "AiKey";

    public const string PolicyName = "AiAccess";

    private const string Bearer = "Bearer ";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        if (!header.StartsWith(Bearer + AiKeys.Prefix, StringComparison.OrdinalIgnoreCase))
        {
            return AuthenticateResult.NoResult();
        }

        var connection = await AiConnections.OpenAsync(db, header[Bearer.Length..].Trim(), clock.GetUtcNow(), Context.RequestAborted);
        return connection is null
            ? AuthenticateResult.Fail("Unknown or ended key.")
            : AuthenticateResult.Success(new AuthenticationTicket(AiCaller.PrincipalFor(connection, SchemeName), SchemeName));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status401Unauthorized;
        Response.Headers[HeaderNames.WWWAuthenticate] = "Bearer realm=\"Gym Bro\"";
        return Response.WriteAsJsonAsync(new { error = "This key doesn't work or has ended. Make a new one in Gym Bro: Settings, Connected AIs." });
    }
}
