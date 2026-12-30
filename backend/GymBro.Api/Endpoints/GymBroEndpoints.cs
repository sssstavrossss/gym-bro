using System.Security.Claims;
using GymBro.Api.Ai;
using GymBro.Api.Auth;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using GymBro.Api.Hosting;
using GymBro.Api.Users;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Endpoints;

public static class GymBroEndpoints
{
    public static WebApplication MapGymBro(this WebApplication app)
    {
        // Anonymous on purpose: the SPA has to read this before it can sign in,
        // and the same image is configured from the environment at startup.
        app.MapGet("/config.json", (HttpContext http, IOptions<EntraOptions> entra) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var value = entra.Value;
            return Results.Json(new PublicClientConfig(
                value.TenantSubdomain,
                value.TenantId,
                value.SpaClientId,
                value.ApiClientId,
                value.Scope));
        });

        var api = app.MapGroup("/api").RequireAuthorization(ApiAccess.PolicyName);
        api.MapGet("/health", Health).AllowAnonymous();
        api.MapGet("/me", Me);
        api.MapProfile();
        api.MapWeighIns();
        api.MapFoods();
        api.MapLogEntries();
        api.MapGroups();
        api.MapRecipes();
        api.MapDescribe();
        api.MapLabel();
        api.MapWorkoutDescribe();
        api.MapReset();
        api.MapRecipeImport();
        api.MapDayStatus();
        api.MapProgress();
        api.MapNutrients();
        api.MapRecalculate();
        api.MapNotifications();
        api.MapExport();
        api.MapExercises();
        api.MapWorkouts();
        api.MapPlans();
        api.MapPlanLibrary();
        api.MapPlanShares();
        api.MapPlanImports();
        api.MapLife();
        api.MapPlanSides();
        api.MapLiftTries();
        api.MapAiConnections();
        api.MapAiSignIn();
        api.MapFallback(() => Results.Json(new { error = "Not found" }, statusCode: StatusCodes.Status404NotFound));

        app.MapConnectedAis();

        // The fallback serves the page for every app route, with the same revalidation as /index.html.
        app.MapFallbackToFile("index.html", AppFiles.Options);
        return app;
    }

    private static async Task<IResult> Health(AppDbContext db, CancellationToken cancellationToken)
    {
        var reachable = false;
        try
        {
            reachable = await db.Database.CanConnectAsync(cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            reachable = false;
        }

        return Results.Ok(new HealthResponse("ok", reachable));
    }

    private static async Task<IResult> Me(ClaimsPrincipal user, UserDirectory users, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(ClaimsReader.ObjectId(user)))
        {
            return Results.Problem(
                title: "Access token is missing an oid claim.",
                statusCode: StatusCodes.Status403Forbidden);
        }

        var row = await users.UpsertAsync(user, cancellationToken);
        return Results.Ok(row);
    }
}

public sealed record HealthResponse(string Status, bool DatabaseReachable);

public sealed record PublicClientConfig(
    string TenantSubdomain,
    string TenantId,
    string SpaClientId,
    string ApiClientId,
    string ApiScope);
