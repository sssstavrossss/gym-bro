using GymBro.Api.Ai;
using GymBro.Api.Auth;
using GymBro.Api.Configuration;
using Microsoft.AspNetCore.Http;

namespace GymBro.Api.Tests;

/// <summary>Who an app is and where it may go back to, and the settings that open the door to it.</summary>
public sealed class AiClientTests
{
    private const string Id = "https://app.example/client.json";

    [Theory]
    [InlineData(AiClient.ClaudeId, true)]
    [InlineData(Id, true)]
    [InlineData("https://app.example/client.json?v=1", true)]
    [InlineData("https://app.example", false)]
    [InlineData("https://app.example/", false)]
    [InlineData("http://app.example/client.json", false)]
    [InlineData("https://app.example:8443/client.json", false)]
    [InlineData("https://user@app.example/client.json", false)]
    [InlineData("https://app.example/client.json#top", false)]
    [InlineData("https://app.example/a/../client.json", false)]
    [InlineData("https://APP.example/client.json", false)]
    [InlineData("https://clаude.ai/oauth/mcp-oauth-client-metadata", false)] // a Cyrillic а
    [InlineData("ftp://app.example/client.json", false)]
    [InlineData("client.json", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void An_app_is_an_address_written_one_way(string? id, bool works) => Assert.Equal(works, AiClient.Address(id) is not null);

    [Theory]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("""{"client_name":"App","redirect_uris":["https://app.example/back"]}""")]
    [InlineData("""{"client_id":"https://other.example/client.json","client_name":"App","redirect_uris":["https://app.example/back"]}""")]
    [InlineData("""{"client_id":"https://app.example/client.json","redirect_uris":["https://app.example/back"]}""")]
    [InlineData("""{"client_id":"https://app.example/client.json","client_name":" \u200b ","redirect_uris":["https://app.example/back"]}""")]
    [InlineData("""{"client_id":"https://app.example/client.json","client_name":"App"}""")]
    [InlineData("""{"client_id":"https://app.example/client.json","client_name":"App","redirect_uris":[1]}""")]
    [InlineData("""{"client_id":"https://app.example/client.json","client_name":"\ud800","redirect_uris":["https://app.example/back"]}""")]
    public void A_document_that_says_too_little_is_no_app(string document) => Assert.Null(AiClient.Read(Id, document));

    [Fact]
    public void A_name_is_one_short_line_that_cant_turn_the_text_around()
    {
        var app = AiClient.Read(Id, """{"client_id":"https://app.example/client.json","client_name":"  Cla\u202eude\n\n by   us and a great many more words than fit ","redirect_uris":["https://app.example/back"]}""");
        Assert.Equal("Claude by us and a great many", app?.CallsItself[..29]);
        Assert.True(app?.CallsItself.Length <= 36);
        // What we call it is the site it comes from.
        Assert.Equal("app.example", app?.Name);
    }

    [Fact]
    public void A_long_site_shows_its_end_because_that_says_whose_it_is()
    {
        var name = new AiClient("https://claude.ai.connect-your-gym-bro-account.evil.example/client.json", "Claude", []).Name;
        Assert.Equal("…t-your-gym-bro-account.evil.example", name);
    }

    [Theory]
    [InlineData("https://app.example/back", true)]
    [InlineData("https://app.example/back?from=us", true)]
    [InlineData("https://app.example/back?from=them", false)]
    [InlineData("https://app.example/back/", false)]
    [InlineData("https://app.example/back#x", false)]
    [InlineData("https://APP.example/back", false)]
    [InlineData("https://app.example:443/back", false)]
    [InlineData("https://me@app.example/back", false)]
    [InlineData("http://app.example/back", false)]
    [InlineData("http://plain.example/back", false)]
    [InlineData("http://localhost:3000/done", true)]
    [InlineData("http://localhost/done", true)]
    [InlineData("http://localhost:3000/else", false)]
    [InlineData("http://127.0.0.1:3000/done", false)]
    [InlineData("http://localhost.example/done", false)]
    [InlineData("app://done", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("/back", false)]
    [InlineData(null, false)]
    public void An_app_goes_back_only_where_it_said(string? back, bool works)
    {
        var app = new AiClient(Id, "App", ["https://app.example/back", "https://app.example/back?from=us", "http://plain.example/back", "http://localhost:8080/done", "app://done", "javascript:alert(1)"]);
        Assert.Equal(works, app.GoesBackTo(back) is not null);
    }

    [Theory]
    [InlineData("", "", true)]
    [InlineData("https://ai.example.com", "https://app.example.com", true)]
    [InlineData("https://ai.example.com/", "https://app.example.com:8445/", true)]
    [InlineData("http://127.0.0.1:8101", "http://127.0.0.1:8100", true)]
    [InlineData("http://ai.example.com", "https://app.example.com", false)]
    [InlineData("https://ai.example.com/mcp", "https://app.example.com", false)]
    [InlineData("ai.example.com", "https://app.example.com", false)]
    [InlineData("https://ai.example.com", "", false)]
    [InlineData("https://ai.example.com", "https://app.example.com/connect", false)]
    public void Settings_that_cant_work_stop_the_start(string publicUrl, string appUrl, bool works)
    {
        var options = new AiSignInOptions { PublicUrl = publicUrl, AppUrl = appUrl };
        Assert.Equal(works, Record.Exception(options.EnsureUsable) is null);
    }

    [Theory]
    [InlineData(" https://ai.example.com/ ")]
    [InlineData("https://AI.Example.com:443")]
    public void Addresses_are_named_one_way_however_they_were_typed(string publicUrl)
    {
        var options = new AiSignInOptions { PublicUrl = publicUrl, AppUrl = "https://app.example.com/" };
        Assert.Equal("https://ai.example.com", options.Issuer);
        Assert.Equal("https://ai.example.com/mcp", options.Resource);
        Assert.Equal("https://app.example.com/connect", options.AllowPage);
    }

    [Theory]
    [InlineData("", "oid-1", "me@example.com", false)]
    [InlineData("*", "oid-1", null, true)]
    [InlineData("you@example.com, ME@example.com", "oid-1", "me@example.com", true)]
    [InlineData("you@example.com OID-1", "oid-1", null, true)]
    [InlineData("you@example.com", "oid-1", null, false)]
    [InlineData("me@example.com.evil", "oid-1", "me@example.com", false)]
    public void Only_listed_accounts_may_connect(string accounts, string userId, string? email, bool allowed) =>
        Assert.Equal(allowed, new AiSignInOptions { PublicUrl = "https://ai.example.com", Accounts = accounts }.Allows(userId, email));

    [Fact]
    public void Nobody_may_connect_while_it_is_off() => Assert.False(new AiSignInOptions { Accounts = "*" }.Allows("oid-1", null));

    [Theory]
    [InlineData("/mcp", AiKeyHandler.SchemeName)]
    [InlineData("/api/me", null)]
    [InlineData("/mcpx", null)]
    public void An_AIs_key_is_never_read_as_a_sign_in_of_the_app(string path, string? scheme) =>
        Assert.Equal(scheme, EntraAuthentication.SchemeFor(new DefaultHttpContext { Request = { Path = path } }));
}
