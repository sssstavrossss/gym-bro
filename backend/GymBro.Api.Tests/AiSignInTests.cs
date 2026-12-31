using System.Buffers.Text;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Authentication;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Connecting an AI by signing in (README → Connected AIs), from the app's side and from the person's.</summary>
[Collection(ApiCollection.Name)]
public sealed class AiSignInTests(ApiFactory factory)
{
    private const string Resource = ApiFactory.AiUrl + "/mcp";

    private const string ClaudeBack = "https://claude.ai/api/mcp/auth_callback";

    private static readonly DateTimeOffset Now = new(2026, 12, 30, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task An_AI_app_finds_its_own_way_in_and_sees_only_what_was_allowed()
    {
        using var person = await SignIn("sign-in-whole");
        Uri? page = null;
        await using var ai = await McpClient.CreateAsync(new HttpClientTransport(
            new HttpClientTransportOptions
            {
                Endpoint = new Uri(Resource),
                TransportMode = HttpTransportMode.StreamableHttp,
                OAuth = new ClientOAuthOptions
                {
                    RedirectUri = new Uri(ClaudeBack),
                    ClientMetadataDocumentUri = new Uri(AiClient.ClaudeId),
                    AuthorizationCallbackHandler = async (asked, _) =>
                    {
                        page = asked.AuthorizationUri;
                        var link = QueryHelpers.ParseQuery(page.Query);
                        var asking = await Read(await person.PostAsJsonAsync("/api/ai/sign-in", new
                        {
                            responseType = (string?)link["response_type"],
                            clientId = (string?)link["client_id"],
                            redirectUri = (string?)link["redirect_uri"],
                            state = link.TryGetValue("state", out var state) ? (string?)state : null,
                            codeChallenge = (string?)link["code_challenge"],
                            codeChallengeMethod = (string?)link["code_challenge_method"],
                            resource = (string?)link["resource"],
                        }));
                        var back = QueryHelpers.ParseQuery(new Uri(await Allow(person, asking, "food")).Query);
                        return new AuthorizationResult
                        {
                            Code = back["code"],
                            State = back.TryGetValue("state", out var same) ? (string?)same : null,
                            Iss = back["iss"],
                        };
                    },
                },
            },
            Door(),
            ownsHttpClient: true));

        Assert.StartsWith(ApiFactory.AppUrl + "/connect?", page?.AbsoluteUri);
        Assert.NotEmpty(await ai.ListToolsAsync());

        var row = Assert.Single(await Listed(person));
        Assert.Equal("Claude", row.GetProperty("name").GetString());
        Assert.True(row.GetProperty("signedIn").GetBoolean());
        Assert.Equal(["food"], row.GetProperty("rights").EnumerateArray().Select(right => right.GetString()));
        Assert.Equal(Now.AddDays(AiLimits.SignedInDays), row.GetProperty("expiresAt").GetDateTimeOffset());
    }

    [Fact]
    public async Task Without_a_working_key_the_door_says_where_to_sign_in()
    {
        using var stranger = Door();
        var first = await Knock(stranger);
        Assert.Equal(HttpStatusCode.Unauthorized, first.StatusCode);
        Assert.Equal(
            $"Bearer resource_metadata=\"{ApiFactory.AiUrl}/.well-known/oauth-protected-resource/mcp\"",
            first.Headers.WwwAuthenticate.ToString());

        var ended = await Knock(Door(AiKeys.New()));
        Assert.Equal(HttpStatusCode.Unauthorized, ended.StatusCode);
        Assert.EndsWith("error=\"invalid_token\"", ended.Headers.WwwAuthenticate.ToString());

        foreach (var path in new[] { "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource" })
        {
            var resource = await Read(await stranger.GetAsync(path));
            Assert.Equal(Resource, resource.GetProperty("resource").GetString());
            Assert.Equal([ApiFactory.AiUrl], resource.GetProperty("authorization_servers").EnumerateArray().Select(item => item.GetString()));
        }

        var issuer = await Read(await stranger.GetAsync("/.well-known/oauth-authorization-server"));
        Assert.Equal(ApiFactory.AiUrl, issuer.GetProperty("issuer").GetString());
        Assert.Equal(ApiFactory.AppUrl + "/connect", issuer.GetProperty("authorization_endpoint").GetString());
        Assert.Equal(ApiFactory.AiUrl + "/oauth/token", issuer.GetProperty("token_endpoint").GetString());
        Assert.True(issuer.GetProperty("client_id_metadata_document_supported").GetBoolean());
        Assert.Equal(["S256"], issuer.GetProperty("code_challenge_methods_supported").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(["none"], issuer.GetProperty("token_endpoint_auth_methods_supported").EnumerateArray().Select(item => item.GetString()));
    }

    [Fact]
    public async Task Nothing_else_of_the_app_answers_at_the_door()
    {
        var root = Directory.CreateTempSubdirectory("gymbro-door-").FullName;
        try
        {
            await File.WriteAllTextAsync(Path.Combine(root, "index.html"), "<!doctype html><title>Gym Bro</title>");
            using var site = factory.WithWebHostBuilder(builder => builder.UseWebRoot(root));
            // Signed in, so what stops it is the door and not a missing sign-in.
            using var person = await SignIn("sign-in-door");
            var oid = person.DefaultRequestHeaders.GetValues("X-Test-Oid");
            using var inside = site.CreateClient();
            using var door = site.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(ApiFactory.AiUrl) });
            inside.DefaultRequestHeaders.Add("X-Test-Oid", oid);
            door.DefaultRequestHeaders.Add("X-Test-Oid", oid);

            foreach (var path in new[] { "/", "/index.html", "/connect", "/oauth/token", "/config.json", "/api/health", "/api/me", "/api/ai/connections", "/api/ai/sign-in" })
            {
                Assert.True((await inside.GetAsync(path)).StatusCode == HttpStatusCode.OK, $"{path} should answer inside");
                var answer = await door.GetAsync(path);
                Assert.True(answer.StatusCode == HttpStatusCode.NotFound, $"{path} got {(int)answer.StatusCode} at the door");
                Assert.Empty(await answer.Content.ReadAsByteArrayAsync());
            }

            foreach (var path in new[] { "/mcp/../api/me", "/mcp%2f..%2fapi/me", "/.well-known/openid-configuration", "/oauth" })
            {
                Assert.True((await door.GetAsync(path)).StatusCode == HttpStatusCode.NotFound, path);
            }

            Assert.Equal(HttpStatusCode.NotFound, (await door.PostAsync("/api/ai/connections", null)).StatusCode);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task There_is_no_stream_to_listen_on()
    {
        using var person = await SignIn("sign-in-stream");
        var (access, _) = await Connect(person, new Link(), "food");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Door().GetAsync("/mcp")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await Door(access).GetAsync("/mcp")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await Door(access).DeleteAsync("/mcp")).StatusCode);
    }

    [Fact]
    public async Task The_app_itself_has_no_door_whatever_a_header_says()
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Forwarded-Host", new Uri(ApiFactory.AiUrl).Host);
        client.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/.well-known/oauth-protected-resource/mcp")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/.well-known/oauth-authorization-server")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/oauth/token", Form(("grant_type", "refresh_token")))).StatusCode);
        Assert.Equal("Bearer realm=\"Gym Bro\"", (await Knock(client)).Headers.WwwAuthenticate.ToString());
    }

    [Fact]
    public async Task Claude_is_known_and_starts_with_the_usual_rights()
    {
        using var person = await SignIn("sign-in-claude");
        var asking = await Read(await Ask(person, new Link()));
        Assert.Equal("Claude", asking.GetProperty("name").GetString());
        Assert.Equal("claude.ai", asking.GetProperty("backHost").GetString());
        Assert.Equal(JsonValueKind.Null, asking.GetProperty("doubt").ValueKind);
        Assert.Equal(ApiFactory.AiTester, asking.GetProperty("account").GetString());
        Assert.Equal(AiRights.AtStart(), asking.GetProperty("rights").EnumerateArray().Select(right => right.GetString()));
        Assert.True(asking.GetProperty("open").GetBoolean());
        Assert.True(asking.GetProperty("room").GetBoolean());

        // "Not now" tells the app, with nothing made.
        var no = new Uri(asking.GetProperty("back").GetString()!);
        Assert.StartsWith(ClaudeBack + "?", no.AbsoluteUri);
        var said = QueryHelpers.ParseQuery(no.Query);
        Assert.Equal("access_denied", said["error"]);
        Assert.Equal("st&te", said["state"]);
        Assert.Equal(ApiFactory.AiUrl, said["iss"]);
        Assert.Empty(await Listed(person));
    }

    [Theory]
    [InlineData(AiClient.ClaudeId, ClaudeBack, "Claude", "claude.ai")]
    [InlineData(AiClient.ChatGptId, "https://chatgpt.com/connector_platform_oauth_redirect", "ChatGPT", "chatgpt.com")]
    public async Task A_known_app_is_named_and_starts_with_what_a_key_does(string clientId, string back, string name, string backHost)
    {
        using var person = await SignIn("sign-in-known");
        var asking = await Read(await Ask(person, new Link { ClientId = clientId, RedirectUri = back }));
        Assert.Equal(JsonValueKind.Null, asking.GetProperty("doubt").ValueKind);
        Assert.Equal(name, asking.GetProperty("name").GetString());
        Assert.Equal(backHost, asking.GetProperty("backHost").GetString());
        Assert.Equal(AiRights.AtStart(), asking.GetProperty("rights").EnumerateArray().Select(right => right.GetString()!));
    }

    [Theory]
    [InlineData(RuleClientReader.UnknownId, "https://fitchat.example/back", "unknown", "fitchat.example", "FitChat", "fitchat.example")]
    [InlineData(AiClient.ClaudeCodeId, "http://localhost:51234/callback", "computer", "Claude Code", "Claude Code", "localhost")]
    [InlineData(AiClient.ClaudeCodeId, "http://127.0.0.1/callback", "computer", "Claude Code", "Claude Code", "127.0.0.1")]
    public async Task An_app_to_doubt_is_named_by_what_is_sure_and_starts_with_nothing_on(
        string clientId, string back, string doubt, string name, string callsItself, string backHost)
    {
        using var person = await SignIn("sign-in-doubt");
        var asking = await Read(await Ask(person, new Link { ClientId = clientId, RedirectUri = back }));
        Assert.Equal(doubt, asking.GetProperty("doubt").GetString());
        Assert.Equal(name, asking.GetProperty("name").GetString());
        Assert.Equal(callsItself, asking.GetProperty("callsItself").GetString());
        Assert.Equal(backHost, asking.GetProperty("backHost").GetString());
        Assert.Empty(asking.GetProperty("rights").EnumerateArray());
    }

    public static TheoryData<string, Link> BrokenLinks => new()
    {
        { "asks for a token instead of a code", new Link { ResponseType = "token" } },
        { "no PKCE", new Link { Challenge = null } },
        { "PKCE that hides nothing", new Link { Method = "plain" } },
        { "a challenge that isn't a hash", new Link { Challenge = new string('*', 43) } },
        { "another server's address", new Link { Resource = "https://other.example/mcp" } },
        { "no app", new Link { ClientId = null } },
        { "an app that isn't an address", new Link { ClientId = "claude" } },
        { "an app without https", new Link { ClientId = "http://claude.ai/oauth/mcp-oauth-client-metadata" } },
        { "a document about another app", new Link { ClientId = RuleClientReader.LyingId, RedirectUri = "https://liar.example/back" } },
        { "goes back somewhere the app never said", new Link { RedirectUri = "https://claude.ai.evil.example/api/mcp/auth_callback" } },
        { "goes back a little further on", new Link { RedirectUri = ClaudeBack + "/more" } },
        { "goes back to this computer, which Claude never said", new Link { RedirectUri = "http://localhost/callback" } },
        { "goes back to a script", new Link { ClientId = RuleClientReader.UnknownId, RedirectUri = "javascript:alert(1)" } },
        { "nowhere to go back to", new Link { RedirectUri = null } },
        { "a state as long as a book", new Link { State = new string('s', 2001) } },
    };

    [Theory]
    [MemberData(nameof(BrokenLinks))]
    public async Task A_link_no_app_would_make_gets_nowhere(string why, Link link)
    {
        using var person = await SignIn("sign-in-broken");
        var answer = await Ask(person, link);
        Assert.True(answer.StatusCode == HttpStatusCode.BadRequest, why);
    }

    [Fact]
    public async Task An_app_that_cant_be_read_can_be_tried_again()
    {
        using var person = await SignIn("sign-in-unread");
        Assert.Equal(HttpStatusCode.FailedDependency, (await Ask(person, new Link { ClientId = "https://gone.example/client.json" })).StatusCode);
    }

    [Fact]
    public async Task The_page_works_for_ten_minutes_and_only_for_the_person_who_opened_it()
    {
        using var person = await SignIn("sign-in-late");
        using var other = await SignIn("sign-in-other");
        var ticket = (await Read(await Ask(person, new Link()))).GetProperty("ticket").GetString();

        Assert.Equal(HttpStatusCode.Gone, (await SayYes(other, ticket, "food")).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await SayYes(person, ticket + "x", "food")).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await SayYes(person, null, "food")).StatusCode);
        factory.Clock.UtcNow = Now.AddMinutes(AiLimits.AllowMinutes).AddSeconds(-1);
        Assert.Equal(HttpStatusCode.OK, (await SayYes(person, ticket, "food")).StatusCode);
        factory.Clock.UtcNow = Now.AddMinutes(AiLimits.AllowMinutes);
        Assert.Equal(HttpStatusCode.Gone, (await SayYes(person, ticket, "food")).StatusCode);
    }

    [Fact]
    public async Task Something_must_be_on_and_it_must_be_a_right_we_have()
    {
        using var person = await SignIn("sign-in-rights");
        var asking = await Read(await Ask(person, new Link()));
        var ticket = asking.GetProperty("ticket").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await SayYes(person, ticket)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SayYes(person, ticket, "food", "everything")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SayYes(person, ticket, "plans")).StatusCode);

        await Connect(person, new Link(), "training", "food", "food");
        var row = Assert.Single(await Listed(person));
        Assert.Equal(["food", "training"], row.GetProperty("rights").EnumerateArray().Select(right => right.GetString()));
    }

    [Fact]
    public async Task An_account_that_isnt_on_the_list_sees_the_page_but_cant_allow()
    {
        using var person = await SignIn("sign-in-closed", "someone@example.com");
        Assert.Equal(JsonValueKind.Null, (await Read(await person.GetAsync("/api/ai/sign-in"))).GetProperty("address").ValueKind);
        var asking = await Read(await Ask(person, new Link()));
        Assert.False(asking.GetProperty("open").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await SayYes(person, asking.GetProperty("ticket").GetString(), "food")).StatusCode);

        using var tester = await SignIn("sign-in-listed");
        Assert.Equal(Resource, (await Read(await tester.GetAsync("/api/ai/sign-in"))).GetProperty("address").GetString());
    }

    [Fact]
    public async Task An_account_taken_off_the_list_stops_within_the_hour_and_goes_on_when_its_back()
    {
        using var person = await SignIn("sign-in-unlisted");
        var (_, refresh) = await Connect(person, new Link(), "food");
        var id = Assert.Single(await Listed(person)).GetProperty("id").GetGuid();
        async Task Email(string email) => await Store(db => db.Users
            .Where(user => db.AiConnections.Any(row => row.Id == id && row.UserId == user.ObjectId))
            .ExecuteUpdateAsync(set => set.SetProperty(user => user.Email, email)));

        await Email("someone@example.com");
        await Refused("invalid_grant", await Renew(refresh));
        await Email(ApiFactory.AiTester);
        Assert.Equal(HttpStatusCode.OK, (await Renew(refresh)).StatusCode);
    }

    [Fact]
    public async Task Only_a_signed_in_person_can_open_or_answer_the_page()
    {
        using var nobody = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await nobody.GetAsync("/api/ai/sign-in")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Ask(nobody, new Link())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await SayYes(nobody, "x", "food")).StatusCode);

        // Nor can an AI let another one in, or give itself more.
        using var person = await SignIn("sign-in-by-ai");
        var (access, _) = await Connect(person, new Link(), "food");
        using var ai = factory.CreateClient();
        ai.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", access);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Ask(ai, new Link())).StatusCode);
    }

    [Fact]
    public async Task Five_is_the_most_and_an_ended_one_of_the_same_app_makes_room()
    {
        using var person = await SignIn("sign-in-five");
        await Connect(person, new Link(), "food");
        for (var i = 0; i < AiLimits.Connections - 1; i++)
        {
            Assert.Equal(HttpStatusCode.OK, (await person.PostAsync("/api/ai/connections", null)).StatusCode);
        }

        var full = await Read(await Ask(person, new Link()));
        Assert.False(full.GetProperty("room").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await SayYes(person, full.GetProperty("ticket").GetString(), "food")).StatusCode);

        var claude = Assert.Single(await Listed(person), row => row.GetProperty("signedIn").GetBoolean()).GetProperty("id").GetGuid();
        await Store(db => db.AiConnections.Where(row => row.Id == claude).ExecuteUpdateAsync(set => set.SetProperty(row => row.ExpiresAt, Now)));
        Assert.False((await Read(await Ask(person, new Link { ClientId = RuleClientReader.UnknownId, RedirectUri = "https://fitchat.example/back" }))).GetProperty("room").GetBoolean());
        await Connect(person, new Link(), "food");

        var rows = await Listed(person);
        Assert.Equal(AiLimits.Connections, rows.Count);
        var again = Assert.Single(rows, row => row.GetProperty("signedIn").GetBoolean());
        Assert.NotEqual(claude, again.GetProperty("id").GetGuid());
        Assert.Equal("Claude", again.GetProperty("name").GetString());
    }

    [Fact]
    public async Task The_fifth_place_can_be_gone_by_the_time_the_app_comes_for_it()
    {
        using var person = await SignIn("sign-in-race");
        var link = new Link();
        var code = await Code(person, link, "food");
        for (var i = 0; i < AiLimits.Connections; i++)
        {
            await person.PostAsync("/api/ai/connections", null);
        }

        await Refused("invalid_grant", await Swap(code, link));
        Assert.Equal(AiLimits.Connections, (await Listed(person)).Count);
    }

    [Fact]
    public async Task Apps_and_keys_that_come_at_once_still_make_five_at_most()
    {
        using var person = await SignIn("sign-in-crowd");
        for (var i = 0; i < AiLimits.Connections - 1; i++)
        {
            await person.PostAsync("/api/ai/connections", null);
        }

        var link = new Link();
        var codes = new List<string>();
        for (var i = 0; i < 3; i++)
        {
            codes.Add(await Code(person, link, "food"));
        }

        var answers = await Task.WhenAll(
            codes.Select(code => Swap(code, link)).Concat(Enumerable.Range(0, 3).Select(_ => person.PostAsync("/api/ai/connections", null))));
        Assert.Single(answers, answer => answer.StatusCode == HttpStatusCode.OK);
        Assert.Equal(AiLimits.Connections, (await Listed(person)).Count);
    }

    [Theory]
    [InlineData("code_verifier", "0123456789012345678901234567890123456789012345", "invalid_grant")]
    [InlineData("code_verifier", null, "invalid_grant")]
    [InlineData("client_id", RuleClientReader.UnknownId, "invalid_grant")]
    [InlineData("client_id", null, "invalid_grant")]
    [InlineData("redirect_uri", "https://claude.ai/other", "invalid_grant")]
    [InlineData("redirect_uri", null, "invalid_grant")]
    [InlineData("code", "gbc_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "invalid_grant")]
    [InlineData("code", null, "invalid_grant")]
    [InlineData("resource", "https://other.example/mcp", "invalid_target")]
    [InlineData("grant_type", "password", "unsupported_grant_type")]
    [InlineData("grant_type", null, "unsupported_grant_type")]
    public async Task A_code_is_worth_nothing_to_anyone_but_the_app_that_asked(string field, string? value, string error)
    {
        using var person = await SignIn("sign-in-code");
        var link = new Link();
        var code = await Code(person, link, "food");
        await Refused(error, await Swap(code, link, (field, value)));
        Assert.Empty(await Listed(person));

        // Trying didn't use it up, nor end anything.
        Assert.Equal(HttpStatusCode.OK, (await Swap(code, link)).StatusCode);
        await Refused(error, await Swap(code, link, (field, value)));
        Assert.Single(await Listed(person));
    }

    [Fact]
    public async Task A_code_used_twice_ends_what_it_opened()
    {
        using var person = await SignIn("sign-in-twice");
        var link = new Link();
        var code = await Code(person, link, "food");
        var (access, refresh) = await Tokens(await Swap(code, link));
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(access))).StatusCode);

        await Refused("invalid_grant", await Swap(code, link));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(access))).StatusCode);
        await Refused("invalid_grant", await Renew(refresh));
        Assert.Empty(await Listed(person));
    }

    [Fact]
    public async Task A_code_taken_twice_at_once_works_for_one_and_ends_what_it_opened()
    {
        using var person = await SignIn("sign-in-at-once");
        var link = new Link();
        var code = await Code(person, link, "food");
        var answers = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Swap(code, link)));
        Assert.Single(answers, answer => answer.StatusCode == HttpStatusCode.OK);
        Assert.All(answers, answer => Assert.True(answer.StatusCode is HttpStatusCode.OK or HttpStatusCode.BadRequest));
        Assert.Empty(await Listed(person));
    }

    [Fact]
    public async Task A_code_is_good_for_a_minute()
    {
        using var person = await SignIn("sign-in-slow");
        var link = new Link();
        var code = await Code(person, link, "food");
        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.CodeSeconds);
        await Refused("invalid_grant", await Swap(code, link));
        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.CodeSeconds - 1);
        Assert.Equal(HttpStatusCode.OK, (await Swap(code, link)).StatusCode);
    }

    [Fact]
    public async Task Tokens_last_an_hour_and_renewing_keeps_the_connection_going()
    {
        using var person = await SignIn("sign-in-renew");
        var (access, refresh) = await Connect(person, new Link(), "food");
        Assert.NotEqual(access, refresh);
        // Each does one thing.
        Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(refresh))).StatusCode);
        await Refused("invalid_grant", await Renew(access));

        factory.Clock.UtcNow = Now.AddMinutes(AiLimits.AccessMinutes).AddSeconds(-1);
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(access))).StatusCode);
        factory.Clock.UtcNow = Now.AddMinutes(AiLimits.AccessMinutes);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(access))).StatusCode);

        var later = Now.AddDays(AiLimits.SignedInDays - 1);
        factory.Clock.UtcNow = later;
        var (next, renewed) = await Tokens(await Renew(refresh));
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(next))).StatusCode);
        var row = Assert.Single(await Listed(person));
        Assert.Equal(later.AddDays(AiLimits.SignedInDays), row.GetProperty("expiresAt").GetDateTimeOffset());

        factory.Clock.UtcNow = later.AddDays(AiLimits.SignedInDays);
        await Refused("invalid_grant", await Renew(renewed));
    }

    [Fact]
    public async Task A_lost_answer_can_be_asked_for_again_but_an_old_token_ends_the_connection()
    {
        using var person = await SignIn("sign-in-stolen");
        var (_, refresh) = await Connect(person, new Link(), "food");
        var (first, next) = await Tokens(await Renew(refresh));
        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.RefreshAgainSeconds);
        var (second, same) = await Tokens(await Renew(refresh));
        // One line of tokens, so someone who took the old one can't start their own.
        Assert.Equal(next, same);
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(first))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(second))).StatusCode);

        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.RefreshAgainSeconds + 1);
        await Refused("invalid_grant", await Renew(refresh));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(second))).StatusCode);
        Assert.Empty(await Listed(person));
    }

    [Fact]
    public async Task What_makes_the_next_token_is_forgotten_once_it_cant_be_asked_for_again()
    {
        using var person = await SignIn("sign-in-forgets");
        var (_, oldest) = await Connect(person, new Link(), "food");
        var (_, older) = await Tokens(await Renew(oldest));
        async Task<bool> Kept(string token)
        {
            var kept = false;
            await Store(async db => kept = await db.AiTokens.AnyAsync(row => row.Hash == AiKeys.Hash(token) && row.NextSalt != null));
            return kept;
        }

        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.RefreshAgainSeconds);
        var (_, latest) = await Tokens(await Renew(older));
        Assert.True(await Kept(oldest));

        factory.Clock.UtcNow = Now.AddSeconds(AiLimits.RefreshAgainSeconds + 1);
        await Tokens(await Renew(latest));
        Assert.False(await Kept(oldest));
        Assert.True(await Kept(older));

        // An old token still gives itself away.
        await Refused("invalid_grant", await Renew(oldest));
        Assert.Empty(await Listed(person));
    }

    [Fact]
    public async Task Renewing_at_once_gives_everyone_the_same_next_token()
    {
        using var person = await SignIn("sign-in-renew-at-once");
        var (_, refresh) = await Connect(person, new Link(), "food");
        var pairs = await Task.WhenAll((await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Renew(refresh)))).Select(Tokens));
        var next = Assert.Single(pairs.Select(pair => pair.Refresh).Distinct());
        Assert.Equal(4, pairs.Select(pair => pair.Access).Distinct().Count());
        Assert.Equal(HttpStatusCode.OK, (await Renew(next)).StatusCode);
    }

    [Fact]
    public async Task Disconnecting_while_it_renews_leaves_nothing_that_works()
    {
        using var person = await SignIn("sign-in-renew-off");
        var (_, refresh) = await Connect(person, new Link(), "food");
        var id = Assert.Single(await Listed(person)).GetProperty("id").GetGuid();
        var renewals = Enumerable.Range(0, 3).Select(_ => Renew(refresh)).ToList();
        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync($"/api/ai/connections/{id}")).StatusCode);
        foreach (var answer in await Task.WhenAll(renewals))
        {
            Assert.True(answer.StatusCode is HttpStatusCode.OK or HttpStatusCode.BadRequest);
            if (answer.StatusCode == HttpStatusCode.OK)
            {
                Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door((await Tokens(answer)).Access))).StatusCode);
            }
        }

        await Store(async db => Assert.False(await db.AiTokens.AnyAsync(row => row.ConnectionId == id)));
    }

    [Theory]
    [InlineData("client_id", RuleClientReader.UnknownId, "invalid_grant")]
    [InlineData("client_id", null, "invalid_grant")]
    [InlineData("resource", "https://other.example/mcp", "invalid_target")]
    public async Task A_refresh_token_is_worth_nothing_to_another_app(string field, string? value, string error)
    {
        using var person = await SignIn("sign-in-refresh");
        var (_, refresh) = await Connect(person, new Link(), "food");
        await Refused(error, await Renew(refresh, (field, value)));
        Assert.Equal(HttpStatusCode.OK, (await Renew(refresh)).StatusCode);
    }

    [Fact]
    public async Task Disconnecting_stops_it_at_once()
    {
        using var person = await SignIn("sign-in-off");
        var (access, refresh) = await Connect(person, new Link(), "food");
        var id = Assert.Single(await Listed(person)).GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync($"/api/ai/connections/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(access))).StatusCode);
        await Refused("invalid_grant", await Renew(refresh));
    }

    [Fact]
    public async Task Secrets_are_kept_as_hashes_only()
    {
        using var person = await SignIn("sign-in-hashes");
        var link = new Link();
        var code = await Code(person, link, "food");
        var (access, refresh) = await Tokens(await Swap(code, link));
        await Store(async db =>
        {
            Assert.True(await db.AiCodes.AnyAsync(row => row.Hash == AiKeys.Hash(code)));
            Assert.Equal(2, await db.AiTokens.CountAsync(row => row.Hash == AiKeys.Hash(access) || row.Hash == AiKeys.Hash(refresh)));
            Assert.False(await db.AiCodes.AnyAsync(row => row.Hash == code));
            Assert.False(await db.AiTokens.AnyAsync(row => row.Hash == access || row.Hash == refresh));
        });
    }

    [Fact]
    public async Task The_token_address_takes_a_plain_form_and_answers_nobody_may_keep()
    {
        using var door = Door();
        var json = await door.PostAsJsonAsync("/oauth/token", new { grant_type = "refresh_token" });
        await Refused("invalid_request", json);
        Assert.True(json.Headers.CacheControl?.NoStore);
        await Refused("invalid_request", await door.PostAsync("/oauth/token", Form(("grant_type", "refresh_token"), ("grant_type", "authorization_code"))));

        using var person = await SignIn("sign-in-kept");
        var link = new Link();
        var given = await Swap(await Code(person, link, "food"), link);
        Assert.True(given.Headers.CacheControl?.NoStore);
        var tokens = await Read(given);
        Assert.Equal("Bearer", tokens.GetProperty("token_type").GetString());
        Assert.Equal(AiLimits.AccessMinutes * 60, tokens.GetProperty("expires_in").GetInt32());
    }

    [Fact]
    public async Task Guessing_at_the_token_address_gets_slowed_down()
    {
        using var door = Door();
        for (var i = 0; i < AiLimits.TokensPerMinute; i++)
        {
            await Refused("unsupported_grant_type", await door.PostAsync("/oauth/token", Form(("grant_type", "guess"))));
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await door.PostAsync("/oauth/token", Form(("grant_type", "guess")))).StatusCode);
        using var another = Door();
        Assert.Equal(HttpStatusCode.BadRequest, (await another.PostAsync("/oauth/token", Form(("grant_type", "guess")))).StatusCode);
    }

    [Fact]
    public async Task Somebody_guessing_at_keys_doesnt_stop_the_signed_in_AIs_at_the_same_address()
    {
        using var person = await SignIn("sign-in-shared-address");
        var address = ApiFactory.NewAddress();
        for (var i = 0; i < AiLimits.KeysPerMinute; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await Knock(Door(AiKeys.New(), address))).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await Knock(Door(AiKeys.New(), address))).StatusCode);
        var (access, refresh) = await Connect(person, new Link(), "food");
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(access, address))).StatusCode);
        var (next, _) = await Tokens(await Renew(refresh));
        Assert.Equal(HttpStatusCode.OK, (await Knock(Door(next, address))).StatusCode);
    }

    [Fact]
    public async Task With_no_public_address_there_is_nothing_to_sign_in_to()
    {
        using var closed = factory.WithWebHostBuilder(builder => builder.UseSetting("AiSignIn:PublicUrl", ""));
        using var person = closed.CreateClient();
        person.DefaultRequestHeaders.Add("X-Test-Oid", TestData.NewUser("sign-in-none"));
        person.DefaultRequestHeaders.Add("X-Test-Email", ApiFactory.AiTester);
        Assert.Equal(JsonValueKind.Null, (await Read(await person.GetAsync("/api/ai/sign-in"))).GetProperty("address").ValueKind);
        Assert.Equal(HttpStatusCode.NotFound, (await Ask(person, new Link())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SayYes(person, "x", "food")).StatusCode);

        using var door = closed.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(ApiFactory.AiUrl) });
        Assert.Equal(HttpStatusCode.NotFound, (await door.GetAsync("/.well-known/oauth-protected-resource/mcp")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await door.PostAsync("/oauth/token", Form(("grant_type", "refresh_token")))).StatusCode);
        Assert.Equal("Bearer realm=\"Gym Bro\"", (await Knock(door)).Headers.WwwAuthenticate.ToString());
    }

    /// <summary>What an app puts in the link to the Allow page. As it is, a good one from Claude.</summary>
    public sealed record Link
    {
        public string Verifier { get; init; } = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

        private readonly string? _challenge;

        private readonly bool _given;

        public string? ResponseType { get; init; } = "code";

        public string? ClientId { get; init; } = AiClient.ClaudeId;

        public string? RedirectUri { get; init; } = ClaudeBack;

        public string? State { get; init; } = "st&te";

        public string? Method { get; init; } = "S256";

        public string? Resource { get; init; } = AiSignInTests.Resource;

        public string? Challenge
        {
            get => _given ? _challenge : Base64Url.EncodeToString(SHA256.HashData(Encoding.ASCII.GetBytes(Verifier)));
            init => (_given, _challenge) = (true, value);
        }
    }

    private async Task<HttpClient> SignIn(string label, string email = ApiFactory.AiTester)
    {
        factory.Clock.UtcNow = Now;
        var person = factory.AsUser(TestData.NewUser(label));
        person.DefaultRequestHeaders.Add("X-Test-Email", email);
        (await person.GetAsync("/api/me")).EnsureSuccessStatusCode();
        return person;
    }

    /// <summary>An AI app out on the internet. Each has its own address there, so one can't use up another's tries.</summary>
    private HttpClient Door(string? token = null, string? address = null)
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(ApiFactory.AiUrl) });
        client.DefaultRequestHeaders.Add("X-Forwarded-For", address ?? ApiFactory.NewAddress());
        client.DefaultRequestHeaders.Authorization = token is null ? null : new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private static Task<HttpResponseMessage> Ask(HttpClient person, Link link) => person.PostAsJsonAsync("/api/ai/sign-in", new
    {
        responseType = link.ResponseType,
        clientId = link.ClientId,
        redirectUri = link.RedirectUri,
        state = link.State,
        codeChallenge = link.Challenge,
        codeChallengeMethod = link.Method,
        resource = link.Resource,
    });

    private static Task<HttpResponseMessage> SayYes(HttpClient person, string? ticket, params string[] rights) =>
        person.PostAsJsonAsync("/api/ai/sign-in/allow", new { ticket, rights });

    /// <summary>The address the browser goes back to.</summary>
    private static async Task<string> Allow(HttpClient person, JsonElement asking, params string[] rights) =>
        (await Read(await SayYes(person, asking.GetProperty("ticket").GetString(), rights))).GetProperty("back").GetString()!;

    private static async Task<string> Code(HttpClient person, Link link, params string[] rights)
    {
        var back = new Uri(await Allow(person, await Read(await Ask(person, link)), rights));
        Assert.StartsWith(link.RedirectUri + "?", back.AbsoluteUri);
        var said = QueryHelpers.ParseQuery(back.Query);
        Assert.Equal(link.State, said["state"]);
        Assert.Equal(ApiFactory.AiUrl, said["iss"]);
        return said["code"]!;
    }

    private async Task<(string Access, string Refresh)> Connect(HttpClient person, Link link, params string[] rights) =>
        await Tokens(await Swap(await Code(person, link, rights), link));

    private Task<HttpResponseMessage> Swap(string code, Link link, params (string Name, string? Value)[] instead) => Send(instead,
        ("grant_type", "authorization_code"),
        ("code", code),
        ("client_id", link.ClientId),
        ("redirect_uri", link.RedirectUri),
        ("code_verifier", link.Verifier),
        ("resource", Resource));

    private Task<HttpResponseMessage> Renew(string refresh, params (string Name, string? Value)[] instead) => Send(instead,
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh),
        ("client_id", AiClient.ClaudeId),
        ("resource", Resource));

    private async Task<HttpResponseMessage> Send((string Name, string? Value)[] instead, params (string Name, string? Value)[] fields)
    {
        using var door = Door();
        return await door.PostAsync("/oauth/token", Form([.. fields.Where(field => instead.All(other => other.Name != field.Name)), .. instead]));
    }

    private static FormUrlEncodedContent Form(params (string Name, string? Value)[] fields) =>
        new(fields.Where(field => field.Value is not null).Select(field => KeyValuePair.Create(field.Name, field.Value)));

    private static async Task<(string Access, string Refresh)> Tokens(HttpResponseMessage answer)
    {
        var body = await Read(answer);
        return (body.GetProperty("access_token").GetString()!, body.GetProperty("refresh_token").GetString()!);
    }

    private static async Task Refused(string error, HttpResponseMessage answer)
    {
        Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
        Assert.Equal(error, (await answer.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
    }

    private static async Task<JsonElement> Read(HttpResponseMessage answer)
    {
        Assert.True(answer.StatusCode == HttpStatusCode.OK, $"{(int)answer.StatusCode}: {await answer.Content.ReadAsStringAsync()}");
        return await answer.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<List<JsonElement>> Listed(HttpClient person) => (await person.GetFromJsonAsync<List<JsonElement>>("/api/ai/connections"))!;

    private static async Task<HttpResponseMessage> Knock(HttpClient client)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, AiServer.Path)
        {
            Content = new StringContent("""{"jsonrpc":"2.0","id":1,"method":"tools/list"}""", Encoding.UTF8, "application/json"),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        return await client.SendAsync(request);
    }

    private async Task Store(Func<AppDbContext, Task> use)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await use(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }
}
