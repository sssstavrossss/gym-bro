using Npgsql;

namespace GymBro.Api.Configuration;

public sealed class EntraOptions
{
    public const string SectionName = "Entra";

    public string TenantSubdomain { get; set; } = "";

    public string TenantId { get; set; } = "";

    public string SpaClientId { get; set; } = "";

    public string ApiClientId { get; set; } = "";

    /// <summary>
    /// Metadata and token authority. Includes <c>/v2.0</c> because that is the
    /// OpenID configuration document the API downloads. MSAL on the SPA uses
    /// the same host without the <c>/v2.0</c> suffix and adds it itself.
    /// </summary>
    public string Authority =>
        $"https://{TenantSubdomain}.ciamlogin.com/{TenantId}/v2.0";

    public string Audience => $"api://{ApiClientId}";

    public string Scope => $"{Audience}/access_as_user";

    public void EnsureConfigured()
    {
        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(TenantSubdomain)) missing.Add("ENTRA_TENANT_SUBDOMAIN");
        if (string.IsNullOrWhiteSpace(TenantId)) missing.Add("ENTRA_TENANT_ID");
        if (string.IsNullOrWhiteSpace(SpaClientId)) missing.Add("ENTRA_SPA_CLIENT_ID");
        if (string.IsNullOrWhiteSpace(ApiClientId)) missing.Add("ENTRA_API_CLIENT_ID");

        if (missing.Count > 0)
        {
            throw new InvalidOperationException(
                "Missing Entra configuration: " + string.Join(", ", missing) +
                ". Copy .env.example to .env and fill these in.");
        }
    }
}

public sealed class PostgresOptions
{
    public const string SectionName = "Postgres";

    public string Host { get; set; } = "localhost";

    public int Port { get; set; } = 5432;

    public string Database { get; set; } = "gymbro";

    public string Username { get; set; } = "gymbro";

    public string Password { get; set; } = "";

    public string ToConnectionString()
    {
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = Host,
            Port = Port,
            Database = Database,
            Username = Username,
            Password = Password,
            // The app runs short queries. Food search's cost estimate is large (a LIKE over every catalogue row,
            // with alias lookups), so Postgres compiled it with JIT on each call: about 1 s of compiling for a
            // query that runs in 50-150 ms.
            Options = "-c jit=off",
        };
        return builder.ConnectionString;
    }
}

public sealed class FoodOptions
{
    public const string SectionName = "Foods";

    public const string DefaultSearchUrl = "https://world.openfoodfacts.org/cgi/search.pl";

    public const string DefaultProductUrl = "https://world.openfoodfacts.org/api/v2/product/";

    public const string DefaultMatvaretabellenUrl = "https://www.matvaretabellen.no/api/nb/foods.json";

    public const string DefaultUserAgent = "GymBro/1.0 (self-hosted nutrition tracker)";

    public string OpenFoodFactsUserAgent { get; set; } = DefaultUserAgent;

    public string OpenFoodFactsSearchUrl { get; set; } = DefaultSearchUrl;

    public string OpenFoodFactsProductUrl { get; set; } = DefaultProductUrl;

    public string MatvaretabellenUrl { get; set; } = DefaultMatvaretabellenUrl;
}

/// <summary>
/// Letting an AI in by signing in (README → Connected AIs → Signing in). It needs an address on the internet, so it
/// is off until <see cref="PublicUrl"/> is set.
/// </summary>
public sealed class AiSignInOptions
{
    public const string SectionName = "AiSignIn";

    /// <summary>The address AI apps reach from the internet, without a path. Only what <see cref="Ai.AiDoor"/> lists answers there.</summary>
    public string PublicUrl { get; set; } = "";

    /// <summary>The app's own address, where the browser opens the Allow page. It can stay on a private network.</summary>
    public string AppUrl { get; set; } = "";

    /// <summary>Who may connect this way: emails or object ids with a comma or space between, or <c>*</c> for everyone.</summary>
    public string Accounts { get; set; } = "";

    /// <summary>The port behind <see cref="PublicUrl"/>. The app listens on it as well as on its own, once sign-in is on.</summary>
    public int Port { get; set; } = 8101;

    public bool On => !string.IsNullOrWhiteSpace(PublicUrl);

    /// <summary>Who hands out the tokens, exactly as every document and answer names it.</summary>
    public string Issuer => new Uri(PublicUrl.Trim()).GetLeftPart(UriPartial.Authority);

    /// <summary>What the tokens open, which is also the address a person pastes into an AI.</summary>
    public string Resource => Issuer + Ai.AiServer.Path;

    /// <summary>Where an AI sends the browser.</summary>
    public string AllowPage => AppUrl.Trim().TrimEnd('/') + "/connect";

    /// <summary>Where a card's Open in Gym Bro leads. Null while the app's address isn't set.</summary>
    public string? ProgressPage => PageAt("/progress");

    public string? TrainPage => PageAt("/train");

    public string? LogPage => PageAt("/log");

    public string? TodayPage => PageAt("/today");

    /// <summary>Whether this account may connect an AI by signing in. Nobody may while it is off.</summary>
    public bool Allows(string userId, string? email)
    {
        var listed = Accounts.Split([',', ';', ' ', '\n', '\r', '\t'], StringSplitOptions.RemoveEmptyEntries);
        return On && listed.Any(entry => entry == "*"
            || entry.Equals(userId, StringComparison.OrdinalIgnoreCase)
            || entry.Equals(email, StringComparison.OrdinalIgnoreCase));
    }

    private string? PageAt(string path) => string.IsNullOrWhiteSpace(AppUrl) ? null : AppUrl.Trim().TrimEnd('/') + path;

    /// <summary>Stops the start when it is on and can't work, instead of failing in the AI's app later.</summary>
    public void EnsureUsable()
    {
        if (!On)
        {
            return;
        }

        if (!IsAddress(PublicUrl))
        {
            throw new InvalidOperationException("AI_PUBLIC_URL must be an https address without a path, like https://ai.example.com.");
        }

        if (!IsAddress(AppUrl))
        {
            throw new InvalidOperationException("Set AI_APP_URL to the address you open Gym Bro at, https and without a path, or leave AI_PUBLIC_URL empty.");
        }
    }

    /// <summary>https and nothing after the host. http is only for this computer, which is how the browser tests run.</summary>
    private static bool IsAddress(string value) =>
        Uri.TryCreate(value.Trim(), UriKind.Absolute, out var url)
        && (url.Scheme == Uri.UriSchemeHttps || (url.Scheme == Uri.UriSchemeHttp && url.IsLoopback))
        && url.PathAndQuery == "/"
        && url.Fragment.Length == 0
        && url.UserInfo.Length == 0;
}

/// <summary>
/// <see cref="Provider"/> is <c>postgres</c> for the app and the test host.
/// </summary>
public sealed class DatabaseOptions
{
    public const string SectionName = "Database";

    public string Provider { get; set; } = "postgres";

    public string Sqlite { get; set; } = "Data Source=gymbro-tests.db";
}
