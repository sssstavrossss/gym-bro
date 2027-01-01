using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using System.Threading.RateLimiting;
using GymBro.Api.Auth;
using Microsoft.AspNetCore.Authentication;
using ModelContextProtocol.AspNetCore;
using ModelContextProtocol.Protocol;

namespace GymBro.Api.Ai;

/// <summary>The address connected AIs talk to (README → Connected AIs): its sign-in, its limit, and its tools.</summary>
public static class AiServer
{
    public const string Path = "/mcp";

    private const string RateLimit = "ConnectedAi";

    /// <summary>What every connected AI is told about reading the numbers and drafting a plan, whatever it's asked.</summary>
    private const string Instructions = """
        Gym Bro is this person's own food, weight and training log. These tools read it. What can change is their plan, their food log and their weigh-ins, and only when they say yes to what you put together for them.

        - For "how is it going" call show_week, which shows the person a card. get_week looks the same week up without showing it. Ask the others for more detail.
        - Weights are always kg. When an answer has `showWeightsIn` or `showFoodIn`, convert to that unit when you talk.
        - A barbell weight includes the bar. A dumbbell weight is one dumbbell.
        - Today isn't over, so don't judge it, and leave it out of averages. The averages here already do.
        - Say how sure a number is: the weight trend and the burn come with a plus or minus.
        - A day with nothing logged is unknown, not a day without food, unless it's marked as fasting.
        - `leftOut` names what the person has switched off for you. Say it's switched off and don't guess it.
        - For how the app works something out, call how_it_works. It gives hints, not formulas, so never make up a formula or its numbers.
        - get_log_overview says how far back the log goes and where it has gaps. Look there before you judge months.
        - For a new plan, let draft_plan make it and don't write one yourself. Ask what it says to ask first. A draft isn't saved until the person says so, and `toUseIt` says how.
        - When an exercise doesn't suit them, get_swaps has what fits instead. Let them pick, then swap it in the draft, or with prepare_swap in the plan they train by now.
        - When they want something they ate logged, look its foods up with find_foods, then put them together with prepare_meal. The calories come from Gym Bro. Give your own estimate only for a food it doesn't have, and say that it is one. Nothing is logged until the person says so, and `toUseIt` says how. To correct a meal, prepare it again with `insteadOf`.
        - When they want a weigh-in logged, use prepare_weigh_in. It works the same way.
        """;

    /// <summary>How every answer is written.</summary>
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver(),
    };

    public static IServiceCollection AddConnectedAis(this IServiceCollection services)
    {
        services.AddScoped<AiCaller>();
        services.AddScoped<AiSignIn>();
        services.AddSingleton<AiKeyTries>();
        services.AddSingleton<AiTurns>();
        services.AddAuthentication().AddScheme<AuthenticationSchemeOptions, AiKeyHandler>(AiKeyHandler.SchemeName, _ => { });
        services.AddAuthorizationBuilder().AddPolicy(AiKeyHandler.PolicyName, policy => policy
            .AddAuthenticationSchemes(AiKeyHandler.SchemeName)
            .RequireClaim(AiCaller.ConnectionClaim));
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(RateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.User.FindFirst(AiCaller.ConnectionClaim)?.Value ?? "",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = AiLimits.CallsPerMinute, Window = TimeSpan.FromMinutes(1) }));
            AiDoor.AddLimit(options);
        });
        services
            .AddMcpServer(options =>
            {
                options.ServerInfo = new Implementation { Name = "gym-bro", Title = "Gym Bro", Version = "1.0.0" };
                options.ServerInstructions = Instructions;
            })
            // Every call stands on its own: nothing about a chat is kept between calls.
            .WithHttpTransport(options => options.SessionMode = HttpServerSessionMode.Stateless)
            .WithTools<AiTools>(Json)
            .WithResources<AiCards>()
            .WithRequestFilters(filters => filters.AddCallToolFilter(AiGate.Filter).AddListToolsFilter(AiCards.Tools));
        return services;
    }

    public static WebApplication MapConnectedAis(this WebApplication app)
    {
        app.MapMcp(Path).RequireAuthorization(AiKeyHandler.PolicyName).RequireRateLimiting(RateLimit).WithMetadata(new AtDoor());
        // An AI may ask for a stream to listen on. Without this it would get the app's page as the answer.
        app.MapMethods(Path, [HttpMethods.Get, HttpMethods.Delete], () => Results.StatusCode(StatusCodes.Status405MethodNotAllowed))
            .RequireAuthorization(AiKeyHandler.PolicyName)
            .WithMetadata(new AtDoor());
        app.MapAiDoor();
        // Whatever else an AI looks for here isn't there, and the app's own page would confuse it.
        app.MapGet("/.well-known/{**path}", () => Results.NotFound());
        return app;
    }
}
