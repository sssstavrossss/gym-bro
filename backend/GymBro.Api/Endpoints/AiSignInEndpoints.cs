using System.Security.Claims;
using GymBro.Api.Ai;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using GymBro.Api.Users;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Endpoints;

/// <summary>
/// The Allow page's two questions: who is asking, and yes (README → Connected AIs). The rules are in
/// <see cref="AiSignIn"/>. An app never calls these; the person does, signed in to the app itself.
/// </summary>
public static class AiSignInEndpoints
{
    public static RouteGroupBuilder MapAiSignIn(this RouteGroupBuilder api)
    {
        api.MapGet("/ai/sign-in", Get);
        api.MapPost("/ai/sign-in", Post);
        api.MapPost("/ai/sign-in/allow", Allow);
        return api;
    }

    /// <summary>The address to give an AI, for a person who may connect one this way.</summary>
    private static async Task<IResult> Get(ClaimsPrincipal principal, UserDirectory users, IOptions<AiSignInOptions> options, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var user = await users.UpsertAsync(principal, cancellationToken);
        return Results.Ok(new AiAddressView(options.Value.Allows(user.ObjectId, user.Email) ? options.Value.Resource : null));
    }

    private static async Task<IResult> Post(
        ClaimsPrincipal principal,
        AiAsk ask,
        UserDirectory users,
        AiSignIn signIn,
        AppDbContext db,
        TimeProvider clock,
        IOptions<AiSignInOptions> options,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!options.Value.On)
        {
            return Results.NotFound();
        }

        var user = await users.UpsertAsync(principal, cancellationToken);
        var (asking, refusal) = await signIn.CheckAsync(user.ObjectId, ask, cancellationToken);
        if (asking is null)
        {
            return Refuse(refusal);
        }

        return Results.Ok(new AiAskingView(
            asking.App.Name,
            asking.App.CallsItself,
            asking.BackHost,
            asking.Doubt switch
            {
                AiDoubt.Unknown => "unknown",
                AiDoubt.ThisComputer => "computer",
                _ => null,
            },
            user.Email ?? user.DisplayName,
            asking.Rights,
            options.Value.Allows(user.ObjectId, user.Email),
            await AiConnections.HasRoomAsync(db, user.ObjectId, asking.App.Id, clock.GetUtcNow(), cancellationToken),
            asking.Back,
            asking.Ticket));
    }

    private static async Task<IResult> Allow(
        ClaimsPrincipal principal,
        AiAllowRequest request,
        UserDirectory users,
        AiSignIn signIn,
        IOptions<AiSignInOptions> options,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!options.Value.On)
        {
            return Results.NotFound();
        }

        var user = await users.UpsertAsync(principal, cancellationToken);
        if (!options.Value.Allows(user.ObjectId, user.Email))
        {
            return ApiResults.Error("Not open to this account yet.", StatusCodes.Status403Forbidden);
        }

        var (back, refusal) = await signIn.AllowAsync(user.ObjectId, request.Ticket, request.Rights, cancellationToken);
        return back is null ? Refuse(refusal) : Results.Ok(new AiAllowedView(back));
    }

    private static IResult Refuse(AiRefusal? refusal) => refusal switch
    {
        // Not a 502: the app takes that as Gym Bro itself being away.
        AiRefusal.CantCheck => ApiResults.Error("Couldn't check who is asking. Try again.", StatusCodes.Status424FailedDependency),
        AiRefusal.TooLate => ApiResults.Error("This page was open too long. Start again in the app you came from.", StatusCodes.Status410Gone),
        AiRefusal.TooMany => ApiResults.Error(AiConnections.TooMany, StatusCodes.Status409Conflict),
        AiRefusal.NoRights => ApiResults.Error("Switch on what it may see first."),
        _ => ApiResults.Error("This link doesn't work. Start again in the app you came from."),
    };
}

public sealed record AiAddressView(string? Address);

/// <param name="Name">What we call the app. Only this and <paramref name="BackHost"/> are sure.</param>
/// <param name="CallsItself">What it says its name is.</param>
/// <param name="Doubt">Why to warn: <c>unknown</c> (<see cref="AiDoubt.Unknown"/>), <c>computer</c> (<see cref="AiDoubt.ThisComputer"/>), or nothing.</param>
/// <param name="Account">The Gym Bro account it would connect to.</param>
/// <param name="Open">Whether this account may connect an AI this way.</param>
/// <param name="Room">Whether it has room for one more.</param>
public sealed record AiAskingView(
    string Name,
    string CallsItself,
    string BackHost,
    string? Doubt,
    string? Account,
    IReadOnlyList<string> Rights,
    bool Open,
    bool Room,
    string Back,
    string Ticket);

public sealed record AiAllowRequest(string? Ticket, IReadOnlyList<string>? Rights);

public sealed record AiAllowedView(string Back);
