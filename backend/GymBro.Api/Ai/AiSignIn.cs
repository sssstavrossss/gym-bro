using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Ai;

/// <summary>What an app's link to the Allow page says, word for word. Nothing in it is trusted yet.</summary>
public sealed record AiAsk(
    string? ResponseType,
    string? ClientId,
    string? RedirectUri,
    string? State,
    string? CodeChallenge,
    string? CodeChallengeMethod,
    string? Resource);

/// <summary>An app that asks properly, for the Allow page.</summary>
/// <param name="Back">Where "Not now" goes: the app hears that the person said no.</param>
/// <param name="Ticket">Proves on Allow that this person saw this app, and when.</param>
public sealed record AiAsking(AiClient App, AiDoubt Doubt, string BackHost, string Back, string Ticket)
{
    /// <summary>What is on when the page opens. Nothing, when there is something to doubt.</summary>
    public string[] Rights => Doubt == AiDoubt.None ? AiRights.AtStart() : [];
}

/// <summary>Why an app wasn't let in.</summary>
public enum AiRefusal
{
    /// <summary>The link isn't one an app would make, or its document doesn't back it up.</summary>
    BrokenLink,

    /// <summary>The app's document couldn't be read now. Later may work.</summary>
    CantCheck,

    /// <summary>The page was open too long, or was opened by someone else.</summary>
    TooLate,

    NoRights,

    TooMany,
}

/// <summary>What an app gets for a code or a refresh token.</summary>
public sealed record AiTokens(string Access, string Refresh);

/// <summary>Why an app gets no tokens, in the words OAuth has for it.</summary>
public sealed record AiTokenError(string Error, string Description);

/// <summary>
/// Letting an app in by signing in instead of with a key (README → Connected AIs). The app sends the browser to the
/// Allow page (<see cref="CheckAsync"/>), the person allows (<see cref="AllowAsync"/>), and the app swaps the code
/// the browser brings back for tokens (<see cref="ExchangeAsync"/>) and later for new ones (<see cref="RefreshAsync"/>).
/// </summary>
public sealed class AiSignIn(
    AppDbContext db,
    IAiClientReader reader,
    IDataProtectionProvider protection,
    IOptions<AiSignInOptions> options,
    AiKeyTries tries,
    TimeProvider clock)
{
    private const int StateMax = 2000;

    /// <summary>A SHA-256 in base64url.</summary>
    private const int ChallengeLength = 43;

    /// <summary>One answer for every reason, so trying things tells nobody which part was right.</summary>
    private static readonly AiTokenError InvalidGrant = new("invalid_grant", "This sign-in doesn't work any more. Connect Gym Bro again.");

    private readonly IDataProtector tickets = protection.CreateProtector("GymBro.AiSignIn");

    public async Task<(AiAsking? Asking, AiRefusal? Refusal)> CheckAsync(string userId, AiAsk ask, CancellationToken cancellationToken)
    {
        if (ask.ResponseType != "code"
            || ask.CodeChallengeMethod != "S256"
            || ask.CodeChallenge is not { Length: ChallengeLength } challenge
            || !Base64Url.IsValid(challenge)
            || ask.State?.Length > StateMax
            || !IsOurs(ask.Resource)
            || AiClient.Address(ask.ClientId) is not { } address)
        {
            return (null, AiRefusal.BrokenLink);
        }

        if (await reader.ReadAsync(address, cancellationToken) is not { } document)
        {
            return (null, AiRefusal.CantCheck);
        }

        if (AiClient.Read(ask.ClientId!, document) is not { } app || app.GoesBackTo(ask.RedirectUri) is not { } back)
        {
            return (null, AiRefusal.BrokenLink);
        }

        var ticket = new Ticket(
            userId,
            app.Id,
            app.Name,
            ask.RedirectUri!,
            challenge,
            ask.State,
            clock.GetUtcNow().AddMinutes(AiLimits.AllowMinutes));
        return (new AiAsking(app, app.DoubtAbout(back), back.IdnHost, BackTo(ticket, "error", "access_denied"), tickets.Protect(JsonSerializer.Serialize(ticket))), null);
    }

    /// <summary>The address that takes the browser back to the app with a code, once the person allowed it.</summary>
    public async Task<(string? Back, AiRefusal? Refusal)> AllowAsync(string userId, string? ticket, IReadOnlyCollection<string>? rights, CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow();
        if (Open(ticket) is not { } asked || asked.UserId != userId || asked.ExpiresAt <= now)
        {
            return (null, AiRefusal.TooLate);
        }

        if (rights is null || rights.Any(right => AiRights.Find(right) is null) || !AiRights.SeesSomething(rights))
        {
            return (null, AiRefusal.NoRights);
        }

        if (!await AiConnections.HasRoomAsync(db, userId, asked.ClientId, now, cancellationToken))
        {
            return (null, AiRefusal.TooMany);
        }

        // One used is kept for a day, so using it a second time still ends what it opened.
        var old = now.AddDays(-1);
        await db.AiCodes.Where(row => row.UserId == userId && row.ExpiresAt < old).ExecuteDeleteAsync(cancellationToken);
        var code = AiKeys.New(AiKeys.CodePrefix);
        db.AiCodes.Add(new AiCode
        {
            Hash = AiKeys.Hash(code),
            UserId = userId,
            ClientId = asked.ClientId,
            Name = asked.Name,
            RedirectUri = asked.RedirectUri,
            Challenge = asked.Challenge,
            Rights = AiRights.InOrder(rights),
            ExpiresAt = now.AddSeconds(AiLimits.CodeSeconds),
        });
        await db.SaveChangesAsync(cancellationToken);
        return (BackTo(asked, "code", code), null);
    }

    /// <summary>
    /// Makes the connection a code stands for. A code works once: a second use means someone else has it too, so it
    /// ends what the first one opened.
    /// </summary>
    public async Task<(AiTokens? Tokens, AiTokenError? Error)> ExchangeAsync(
        string? code,
        string? clientId,
        string? redirectUri,
        string? verifier,
        string? resource,
        CancellationToken cancellationToken)
    {
        if (!IsOurs(resource))
        {
            return (null, WrongResource);
        }

        if (!AiKeys.Looks(code, AiKeys.CodePrefix))
        {
            return (null, InvalidGrant);
        }

        var now = clock.GetUtcNow();
        var hash = AiKeys.Hash(code!);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var allowed = await db.AiCodes.AsNoTracking().FirstOrDefaultAsync(row => row.Hash == hash, cancellationToken);
        if (allowed is null || allowed.ClientId != clientId || allowed.RedirectUri != redirectUri || !Proves(verifier, allowed.Challenge))
        {
            return (null, InvalidGrant);
        }

        var id = Guid.NewGuid();
        var first = await db.AiCodes.Where(row => row.Hash == hash && row.UsedFor == null)
            .ExecuteUpdateAsync(set => set.SetProperty(row => row.UsedFor, id), cancellationToken) > 0;
        if (!first)
        {
            await db.AiConnections
                .Where(row => db.AiCodes.Any(used => used.Hash == hash && used.UsedFor == row.Id))
                .ExecuteDeleteAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return (null, InvalidGrant);
        }

        if (allowed.ExpiresAt <= now)
        {
            return (null, InvalidGrant);
        }

        var connection = new AiConnection
        {
            Id = id,
            UserId = allowed.UserId,
            Name = allowed.Name,
            ClientId = allowed.ClientId,
            Rights = allowed.Rights,
            CreatedAt = now,
            ExpiresAt = now.AddDays(AiLimits.SignedInDays),
        };
        if (!await AiConnections.AddAsync(db, connection, now, cancellationToken))
        {
            return (null, new AiTokenError("invalid_grant", AiConnections.TooMany));
        }

        var tokens = new AiTokens(AiKeys.New(), AiKeys.New(AiKeys.RefreshPrefix));
        db.AiTokens.AddRange(Access(tokens.Access, connection.Id, now), Refresh(tokens.Refresh, connection.Id, now));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        tries.Tell(tokens.Access, works: true);
        return (tokens, null);
    }

    /// <summary>
    /// New tokens for a refresh token, which stops working. Using it again soon after is an answer that got lost, and
    /// gives the same refresh token. Later than that, two hold the same token, and the connection ends for both. An
    /// account that is off the list gets none.
    /// </summary>
    public async Task<(AiTokens? Tokens, AiTokenError? Error)> RefreshAsync(string? refresh, string? clientId, string? resource, CancellationToken cancellationToken)
    {
        if (!IsOurs(resource))
        {
            return (null, WrongResource);
        }

        if (!AiKeys.Looks(refresh, AiKeys.RefreshPrefix))
        {
            return (null, InvalidGrant);
        }

        var now = clock.GetUtcNow();
        var hash = AiKeys.Hash(refresh!);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var owner = await (
            from token in db.AiTokens
            join connection in db.AiConnections on token.ConnectionId equals connection.Id
            join user in db.Users on connection.UserId equals user.ObjectId
            where token.Hash == hash && token.ExpiresAt > now && connection.ClientId == clientId
            select new { connection.Id, user.ObjectId, user.Email }).FirstOrDefaultAsync(cancellationToken);
        // The connection is written first, so two renewals and a disconnect at once wait for each other here.
        var ends = now.AddDays(AiLimits.SignedInDays);
        if (owner is null
            || !options.Value.Allows(owner.ObjectId, owner.Email)
            || await db.AiConnections.Where(row => row.Id == owner.Id)
                .ExecuteUpdateAsync(set => set.SetProperty(row => row.ExpiresAt, ends), cancellationToken) == 0)
        {
            return (null, InvalidGrant);
        }

        var used = await db.AiTokens.SingleAsync(row => row.Hash == hash, cancellationToken);
        var tooLate = now.AddSeconds(-AiLimits.RefreshAgainSeconds);
        if (used.ReplacedAt < tooLate)
        {
            await db.AiConnections.Where(row => row.Id == owner.Id).ExecuteDeleteAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return (null, InvalidGrant);
        }

        var first = used.NextSalt is null;
        used.ReplacedAt ??= now;
        used.NextSalt ??= AiKeys.NewSalt();
        var tokens = new AiTokens(AiKeys.New(), AiKeys.Next(refresh!, used.NextSalt));
        db.AiTokens.Add(Access(tokens.Access, owner.Id, now));
        if (first)
        {
            db.AiTokens.Add(Refresh(tokens.Refresh, owner.Id, now));
        }

        await db.SaveChangesAsync(cancellationToken);
        await db.AiTokens.Where(row => row.ConnectionId == owner.Id && row.ExpiresAt <= now).ExecuteDeleteAsync(cancellationToken);
        // With its salt, an old token and this table would give every token after it.
        await db.AiTokens.Where(row => row.ConnectionId == owner.Id && row.ReplacedAt < tooLate && row.NextSalt != null)
            .ExecuteUpdateAsync(set => set.SetProperty(row => row.NextSalt, (byte[]?)null), cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        tries.Tell(tokens.Access, works: true);
        return (tokens, null);
    }

    private static AiTokenError WrongResource { get; } = new("invalid_target", "These tokens open Gym Bro's own address only.");

    private static AiToken Access(string secret, Guid connectionId, DateTimeOffset now) =>
        new() { Hash = AiKeys.Hash(secret), ConnectionId = connectionId, ExpiresAt = now.AddMinutes(AiLimits.AccessMinutes) };

    private static AiToken Refresh(string secret, Guid connectionId, DateTimeOffset now) =>
        new() { Hash = AiKeys.Hash(secret), ConnectionId = connectionId, ExpiresAt = now.AddDays(AiLimits.SignedInDays) };

    /// <summary>The app names what it wants to open. An older one doesn't, and there is only one thing here.</summary>
    private bool IsOurs(string? resource) =>
        string.IsNullOrEmpty(resource) || resource.TrimEnd('/') == options.Value.Resource;

    private string BackTo(Ticket asked, string name, string value) =>
        QueryHelpers.AddQueryString(asked.RedirectUri, new Dictionary<string, string?>
        {
            [name] = value,
            ["state"] = asked.State,
            ["iss"] = options.Value.Issuer,
        });

    private Ticket? Open(string? ticket)
    {
        try
        {
            return ticket is null ? null : JsonSerializer.Deserialize<Ticket>(tickets.Unprotect(ticket));
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException or FormatException)
        {
            return null;
        }
    }

    /// <summary>PKCE: only whoever made the link knows the text its challenge is the hash of.</summary>
    private static bool Proves(string? verifier, string challenge) =>
        verifier is { Length: >= 43 and <= 128 }
        && CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(Base64Url.EncodeToString(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)))),
            Encoding.ASCII.GetBytes(challenge));

    private sealed record Ticket(
        string UserId,
        string ClientId,
        string Name,
        string RedirectUri,
        string Challenge,
        string? State,
        DateTimeOffset ExpiresAt);
}
