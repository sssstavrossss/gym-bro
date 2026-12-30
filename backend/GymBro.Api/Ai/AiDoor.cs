using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;
using GymBro.Api.Configuration;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Ai;

/// <summary>Marks an endpoint that answers at the door. Anything new stays inside until it's marked.</summary>
/// <param name="Only">It answers there and nowhere else.</param>
public sealed record AtDoor(bool Only = false);

/// <summary>
/// The part of Gym Bro that can be opened to the internet, for AIs that sign in (README → Connected AIs). It has a
/// port of its own, and only what is marked <see cref="AtDoor"/> answers on it: not the app, not its API. The port
/// decides, never a header, because a header is whatever the caller says it is.
/// </summary>
public static class AiDoor
{
    /// <summary>Says who hands out the tokens. An AI looks under the full path first, then without it.</summary>
    public const string ResourcePath = "/.well-known/oauth-protected-resource";

    public const string IssuerPath = "/.well-known/oauth-authorization-server";

    public const string TokenPath = "/oauth/token";

    private const string RateLimit = "AiTokens";

    /// <summary>A request for tokens is a few short fields.</summary>
    private const int TokenBytes = 16 * 1024;

    public static bool IsAt(HttpContext http, AiSignInOptions options) => options.On && http.Connection.LocalPort == options.Port;

    /// <summary>Where an AI without a key that works finds out how to sign in.</summary>
    public static string ResourceDocument(AiSignInOptions options) => options.Issuer + ResourcePath + AiServer.Path;

    public static void AddLimit(RateLimiterOptions limits) =>
        limits.AddPolicy(RateLimit, PerCaller(AiLimits.TokensPerMinute));

    /// <summary>So many a minute for each address that asks.</summary>
    public static Func<HttpContext, RateLimitPartition<string>> PerCaller(int permits) => http => RateLimitPartition.GetFixedWindowLimiter(
        CallerOf(http.Connection.RemoteIpAddress),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1) });

    /// <summary>An IPv6 caller has a whole /64 to itself and could use a new address for every call, so that counts as one.</summary>
    private static string CallerOf(IPAddress? address) => address switch
    {
        null => "",
        { IsIPv4MappedToIPv6: true } => address.MapToIPv4().ToString(),
        { AddressFamily: AddressFamily.InterNetworkV6 } => Convert.ToHexString(address.GetAddressBytes(), 0, 8),
        _ => address.ToString(),
    };

    /// <summary>Before everything that could answer.</summary>
    public static WebApplication UseAiDoor(this WebApplication app)
    {
        var options = app.Services.GetRequiredService<IOptions<AiSignInOptions>>().Value;
        app.Use((http, next) =>
        {
            var mark = http.GetEndpoint()?.Metadata.GetMetadata<AtDoor>();
            if (IsAt(http, options) ? mark is null : mark is { Only: true })
            {
                http.Response.StatusCode = StatusCodes.Status404NotFound;
                return Task.CompletedTask;
            }

            return next(http);
        });
        return app;
    }

    public static WebApplication MapAiDoor(this WebApplication app)
    {
        var door = app.MapGroup("").WithMetadata(new AtDoor(Only: true));
        door.MapGet(ResourcePath, Resource);
        door.MapGet(ResourcePath + AiServer.Path, Resource);
        door.MapGet(IssuerPath, Issuer);
        door.MapPost(TokenPath, TokenAsync)
            .WithMetadata(new RequestSizeLimitAttribute(TokenBytes))
            .RequireRateLimiting(RateLimit);
        return app;
    }

    private static IResult Resource(IOptions<AiSignInOptions> options) => Results.Json(new Dictionary<string, object>
    {
        ["resource"] = options.Value.Resource,
        ["resource_name"] = "Gym Bro",
        ["authorization_servers"] = new[] { options.Value.Issuer },
        ["bearer_methods_supported"] = new[] { "header" },
    });

    private static IResult Issuer(IOptions<AiSignInOptions> options) => Results.Json(new Dictionary<string, object>
    {
        ["issuer"] = options.Value.Issuer,
        ["authorization_endpoint"] = options.Value.AllowPage,
        ["token_endpoint"] = options.Value.Issuer + TokenPath,
        ["response_types_supported"] = new[] { "code" },
        ["response_modes_supported"] = new[] { "query" },
        ["grant_types_supported"] = new[] { "authorization_code", "refresh_token" },
        ["token_endpoint_auth_methods_supported"] = new[] { "none" },
        ["code_challenge_methods_supported"] = new[] { "S256" },
        ["client_id_metadata_document_supported"] = true,
        ["authorization_response_iss_parameter_supported"] = true,
    });

    private static async Task<IResult> TokenAsync(HttpContext http, AiSignIn signIn, CancellationToken cancellationToken)
    {
        http.Response.Headers.CacheControl = "no-store";
        if (await FieldsAsync(http.Request, cancellationToken) is not { } fields)
        {
            return Refuse(new("invalid_request", "Send each field once, as application/x-www-form-urlencoded."));
        }

        string? Field(string name) => fields.GetValueOrDefault(name);
        var (tokens, error) = Field("grant_type") switch
        {
            "authorization_code" => await signIn.ExchangeAsync(Field("code"), Field("client_id"), Field("redirect_uri"), Field("code_verifier"), Field("resource"), cancellationToken),
            "refresh_token" => await signIn.RefreshAsync(Field("refresh_token"), Field("client_id"), Field("resource"), cancellationToken),
            _ => (null, new("unsupported_grant_type", "Only authorization_code and refresh_token.")),
        };
        return tokens is null
            ? Refuse(error!)
            : Results.Json(new Dictionary<string, object>
            {
                ["access_token"] = tokens.Access,
                ["token_type"] = "Bearer",
                ["expires_in"] = AiLimits.AccessMinutes * 60,
                ["refresh_token"] = tokens.Refresh,
            });
    }

    /// <summary>The form's fields, or null when it isn't one or says something twice.</summary>
    private static async Task<IReadOnlyDictionary<string, string>?> FieldsAsync(HttpRequest request, CancellationToken cancellationToken)
    {
        if (request.ContentType?.StartsWith("application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase) != true)
        {
            return null;
        }

        try
        {
            var form = await request.ReadFormAsync(cancellationToken);
            return form.Any(field => field.Value.Count != 1) ? null : form.ToDictionary(field => field.Key, field => field.Value.ToString());
        }
        catch (InvalidDataException)
        {
            return null;
        }
    }

    private static IResult Refuse(AiTokenError error) =>
        Results.Json(new Dictionary<string, object> { ["error"] = error.Error, ["error_description"] = error.Description }, statusCode: StatusCodes.Status400BadRequest);
}
