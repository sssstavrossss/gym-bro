using System.Security.Claims;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using GymBro.Api.Users;

namespace GymBro.Api.Endpoints;

/// <summary>
/// The caller's connected AIs, for Settings (README → Connected AIs): make a key, choose what it may see, read what
/// it did, disconnect. The rules are in <see cref="AiConnections"/>. An AI's own key doesn't open these.
/// </summary>
public static class AiConnectionEndpoints
{
    public static RouteGroupBuilder MapAiConnections(this RouteGroupBuilder api)
    {
        api.MapGet("/ai/connections", Get);
        api.MapPost("/ai/connections", Post);
        api.MapPut("/ai/connections/{id:guid}", Put);
        api.MapDelete("/ai/connections/{id:guid}", Delete);
        api.MapGet("/ai/connections/{id:guid}/calls", Calls);
        return api;
    }

    private static async Task<IResult> Get(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        return Results.Ok((await AiConnections.ListAsync(db, Caller.Id(principal), cancellationToken)).Select(ToView));
    }

    /// <summary>A new connection. This answer is the only one that ever holds the key, so nothing may keep it.</summary>
    private static async Task<IResult> Post(
        ClaimsPrincipal principal,
        HttpContext http,
        UserDirectory users,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        await users.UpsertAsync(principal, cancellationToken);
        if (await AiConnections.CreateAsync(db, Caller.Id(principal), clock.GetUtcNow(), cancellationToken) is not { } made)
        {
            return ApiResults.Error(AiConnections.TooMany, StatusCodes.Status409Conflict);
        }

        http.Response.Headers.CacheControl = "no-store";
        return Results.Ok(new AiConnectionMade(ToView(made.Row), made.Key));
    }

    private static async Task<IResult> Put(ClaimsPrincipal principal, Guid id, AiRightsRequest request, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (request.Rights is not { } rights || rights.Any(right => AiRights.Find(right) is null))
        {
            return ApiResults.Error(AiConnections.UnknownRight);
        }

        return await AiConnections.SetRightsAsync(db, Caller.Id(principal), id, rights, cancellationToken) ? Results.NoContent() : Results.NotFound();
    }

    private static async Task<IResult> Delete(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        return await AiConnections.EndAsync(db, Caller.Id(principal), id, cancellationToken) ? Results.NoContent() : Results.NotFound();
    }

    private static async Task<IResult> Calls(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        return await AiConnections.CallsAsync(db, Caller.Id(principal), id, cancellationToken) is { } calls
            ? Results.Ok(calls.Select(call => new AiCallView(call.At, call.Tool, call.FromDate, call.ToDate)))
            : Results.NotFound();
    }

    private static AiConnectionView ToView(AiConnection row) => new(row.Id, row.Name, row.ClientId is not null, row.Rights, row.CreatedAt, row.ExpiresAt, row.LastUsedAt);
}

public sealed record AiRightsRequest(IReadOnlyList<string>? Rights);

/// <param name="SignedIn">It signed in, so it has no key and lasts as long as it's used.</param>
public sealed record AiConnectionView(
    Guid Id,
    string Name,
    bool SignedIn,
    IReadOnlyList<string> Rights,
    DateTimeOffset CreatedAt,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? LastUsedAt);

public sealed record AiConnectionMade(AiConnectionView Connection, string Key);

public sealed record AiCallView(DateTimeOffset At, string Tool, DateOnly? From, DateOnly? To);
