using System.Net.Http.Headers;
using GymBro.Api.Ai;
using GymBro.Api.Auth;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using GymBro.Api.Describe;
using GymBro.Api.Endpoints;
using GymBro.Api.Foods;
using GymBro.Api.Hosting;
using GymBro.Api.Training;
using GymBro.Api.Users;
using GymBro.Api.Videos;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;

EnvFile.Load();

var builder = WebApplication.CreateBuilder(args);
var testing = builder.Environment.IsEnvironment("Testing");
var e2e = builder.Environment.IsEnvironment("E2e");

builder.Services.Configure<EntraOptions>(builder.Configuration.GetSection(EntraOptions.SectionName));
builder.Services.Configure<PostgresOptions>(builder.Configuration.GetSection(PostgresOptions.SectionName));
builder.Services.Configure<FoodOptions>(builder.Configuration.GetSection(FoodOptions.SectionName));
builder.Services.Configure<AiSignInOptions>(builder.Configuration.GetSection(AiSignInOptions.SectionName));
var aiSignIn = builder.Configuration.GetSection(AiSignInOptions.SectionName).Get<AiSignInOptions>() ?? new AiSignInOptions();
aiSignIn.EnsureUsable();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddGymBroCompression();
builder.Services.AddScoped<UserDirectory>();
builder.Services.AddScoped<FoodTableImporter>();
builder.Services.AddScoped<MatvaretabellenImporter>();
builder.Services.AddScoped<LivsmedelsverketImporter>();
builder.Services.AddScoped<FineliImporter>();
builder.Services.AddScoped<UsdaImporter>();
builder.Services.AddScoped<KassalappImporter>();
builder.Services.AddSingleton<UsualAmounts>();
builder.Services.Configure<WebPushOptions>(builder.Configuration.GetSection(WebPushOptions.SectionName));
builder.Services.AddScoped<MondayReminder>();
builder.Services.Configure<DescribeOptions>(builder.Configuration.GetSection(DescribeOptions.SectionName));
var describe = builder.Configuration.GetSection(DescribeOptions.SectionName).Get<DescribeOptions>() ?? new DescribeOptions();
if (testing || e2e)
{
    // Tests never call Claude. The rule model answers the same way every time.
    builder.Services.AddSingleton<IMealModel, RuleMealModel>();
    builder.Services.AddSingleton<ILabelModel, RuleLabelModel>();
    builder.Services.AddSingleton<IWorkoutModel, RuleWorkoutModel>();
    builder.Services.AddSingleton<IPlanReader, RulePlanReader>();
    builder.Services.AddSingleton<IRecipePageFetcher, RulePageFetcher>();
    builder.Services.AddSingleton<IAiClientReader, RuleClientReader>();
    builder.Services.AddSingleton(new DescribeSwitch(true));
    // Nor YouTube: the same few videos for every exercise.
    builder.Services.AddSingleton<RuleVideoSource>();
    builder.Services.AddSingleton<IVideoSource>(services => services.GetRequiredService<RuleVideoSource>());
}
else
{
    builder.Services.AddSingleton<ClaudeAsk>();
    builder.Services.AddSingleton<IMealModel, ClaudeMealModel>();
    builder.Services.AddSingleton<ILabelModel, ClaudeLabelModel>();
    builder.Services.AddSingleton<IWorkoutModel, ClaudeWorkoutModel>();
    builder.Services.AddSingleton<IPlanReader, ClaudePlanReader>();
    builder.Services.AddSingleton<IRecipePageFetcher, PublicPageFetcher>();
    builder.Services.AddSingleton<IAiClientReader, PublicClientReader>();
    builder.Services.AddSingleton(new DescribeSwitch(describe.IsConfigured));
    builder.Services.AddHttpClient<IVideoSource, YouTubeVideoSource>(client =>
    {
        client.BaseAddress = new Uri(YouTubeVideoSource.ApiUrl);
        client.Timeout = TimeSpan.FromSeconds(8);
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    });
}

builder.Services.Configure<YouTubeOptions>(builder.Configuration.GetSection(YouTubeOptions.SectionName));
builder.Services.AddSingleton<VideoGate>();
builder.Services.AddScoped<ExerciseVideos>();

builder.Services.AddScoped<MealDescriber>();
builder.Services.AddSingleton<OpenFoodFactsGate>();
builder.Services.AddHttpClient<IOpenFoodFactsClient, OpenFoodFactsClient>((serviceProvider, client) =>
{
    var foods = serviceProvider.GetRequiredService<Microsoft.Extensions.Options.IOptions<FoodOptions>>().Value;
    var agent = string.IsNullOrWhiteSpace(foods.OpenFoodFactsUserAgent)
        ? FoodOptions.DefaultUserAgent
        : foods.OpenFoodFactsUserAgent;
    client.Timeout = TimeSpan.FromSeconds(8);
    client.DefaultRequestHeaders.UserAgent.ParseAdd(agent);
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
}).ConfigurePrimaryHttpMessageHandler(OpenFoodFactsClient.CreateHandler);
builder.Services.AddHttpClient("matvaretabellen", client =>
{
    client.Timeout = TimeSpan.FromMinutes(2);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("GymBro/1.0 (self-hosted; Matvaretabellen import)");
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
});
builder.Services.AddHttpClient("livsmedelsverket", client =>
{
    client.BaseAddress = new Uri(Livsmedelsverket.ApiUrl);
    client.Timeout = TimeSpan.FromSeconds(30);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("GymBro/1.0 (self-hosted; Livsmedelsverket import)");
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
});
if (!testing && !e2e)
{
    builder.Services.AddHostedService<MondayReminderHostedService>();
    builder.Services.AddHostedService<VideoSweepHostedService>();
}

var database = builder.Configuration.GetSection(DatabaseOptions.SectionName).Get<DatabaseOptions>() ?? new DatabaseOptions();
var postgres = builder.Configuration.GetSection(PostgresOptions.SectionName).Get<PostgresOptions>() ?? new PostgresOptions();

builder.Services.AddDbContext<AppDbContext>(options =>
{
    options.AddInterceptors(new FoodSearchTextInterceptor());
    if (string.Equals(database.Provider, "sqlite", StringComparison.OrdinalIgnoreCase))
    {
        options.UseSqlite(database.Sqlite);
    }
    else
    {
        options.UseNpgsql(postgres.ToConnectionString());
    }
});

if (e2e)
{
    var enabled = builder.Configuration["E2E_AUTH"];
    if (!string.Equals(enabled, "true", StringComparison.OrdinalIgnoreCase))
    {
        throw new InvalidOperationException(
            "The E2e environment refuses to start unless E2E_AUTH=true. Do not use E2e for a real deployment.");
    }

    if (string.IsNullOrEmpty(postgres.Password))
    {
        throw new InvalidOperationException(
            "Set POSTGRES_PASSWORD in .env (or Postgres__Password) before starting the API.");
    }

    builder.Services.AddAuthentication(E2eAuthHandler.SchemeName)
        .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, E2eAuthHandler>(
            E2eAuthHandler.SchemeName,
            _ => { });
}
else if (!testing)
{
    var entra = builder.Configuration.GetSection(EntraOptions.SectionName).Get<EntraOptions>() ?? new EntraOptions();
    entra.EnsureConfigured();
    if (string.IsNullOrEmpty(postgres.Password))
    {
        throw new InvalidOperationException(
            "Set POSTGRES_PASSWORD in .env (or Postgres__Password) before starting the API.");
    }

    builder.AddEntraExternalId(entra);
}

builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(ApiAccess.PolicyName, policy =>
    {
        policy.RequireAuthenticatedUser();
        policy.RequireAssertion(context => ApiAccess.HasAcceptedScope(context.User));
    });
});
// After the app's own sign-in, which stays the default: an AI's key opens /mcp and nothing else.
builder.Services.AddConnectedAis();

// TLS stops at the reverse proxy (Tailscale serve). The app is plain HTTP.
// Forwarded headers restore the original https scheme and host. The known-proxy
// list is cleared so the local proxy is trusted. Keep the host publish on
// loopback: any client that can connect could otherwise spoof those headers.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders =
        ForwardedHeaders.XForwardedFor |
        ForwardedHeaders.XForwardedProto |
        ForwardedHeaders.XForwardedHost;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

// Production keeps keys on the Compose volume. Every other environment
// (Development, Testing, E2e) uses a directory under the content root.
var keysPath = builder.Configuration["DataProtection:KeysPath"];
if (string.IsNullOrWhiteSpace(keysPath))
{
    keysPath = builder.Environment.IsProduction()
        ? "/var/lib/gymbro/keys"
        : Path.Combine(builder.Environment.ContentRootPath, ".data", "keys");
}

var keysDirectory = new DirectoryInfo(keysPath);
keysDirectory.Create();
builder.Services.AddDataProtection()
    .SetApplicationName("GymBro")
    .PersistKeysToFileSystem(keysDirectory);

if (!testing && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ASPNETCORE_URLS")))
{
    var address = builder.Configuration["BIND_ADDRESS"];
    if (string.IsNullOrWhiteSpace(address))
    {
        address = "127.0.0.1";
    }

    var port = builder.Configuration["BIND_PORT"];
    if (string.IsNullOrWhiteSpace(port))
    {
        port = "8100";
    }

    builder.WebHost.UseUrls($"http://{address}:{port}");
}

if (aiSignIn.On && builder.WebHost.GetSetting(WebHostDefaults.ServerUrlsKey) is { Length: > 0 } listening)
{
    // The same addresses again, on the port that may be opened to the internet (AiDoor).
    var addresses = listening.Split(';', StringSplitOptions.RemoveEmptyEntries);
    var door = addresses.Select(BindingAddress.Parse).Select(at => $"{at.Scheme}://{at.Host}:{aiSignIn.Port}");
    builder.WebHost.UseUrls([.. addresses, .. door]);
}

var app = builder.Build();

app.UseForwardedHeaders();
app.UseSecurityHeaders();
app.UseAiDoor();
// Before the static files and endpoints, so both are compressed.
app.UseResponseCompression();

if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
}

app.UseAuthentication();
app.UseAuthorization();
// After sign-in: the limit is counted per connected AI.
app.UseRateLimiter();

app.UseDefaultFiles();
app.UseStaticFiles(AppFiles.Options);

app.MapGymBro();

if (e2e)
{
    app.Logger.LogWarning("E2E authentication is enabled. Do not expose this environment.");
}

if (!app.Environment.IsEnvironment("Testing"))
{
    // Migrations run before Kestrel opens the socket, so this is the line that
    // says where the app will be once Postgres is ready.
    var urls = Environment.GetEnvironmentVariable("ASPNETCORE_URLS");
    if (string.IsNullOrWhiteSpace(urls))
    {
        var address = builder.Configuration["BIND_ADDRESS"];
        var port = builder.Configuration["BIND_PORT"];
        urls = $"http://{(string.IsNullOrWhiteSpace(address) ? "127.0.0.1" : address)}:{(string.IsNullOrWhiteSpace(port) ? "8100" : port)}";
    }

    app.Logger.LogInformation("Gym Bro will listen on {Urls} after the database migration.", urls);
}

await app.ApplyMigrationsAsync();

if (args.Contains("--import-matvaretabellen"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var importer = scope.ServiceProvider.GetRequiredService<MatvaretabellenImporter>();
    try
    {
        var result = await importer.ImportOfficialAsync(CancellationToken.None);
        Console.WriteLine(
            $"Matvaretabellen: {result.Upserted} foods upserted, {result.Retired} retired, {result.Skipped} skipped, {result.Keywords} keywords, {result.Categories} category words.");
        Console.WriteLine(result.Coverage);
        Console.WriteLine(result.UsualAmounts);
        Console.WriteLine(Matvaretabellen.Citation);
        if (result.Upserted == 0)
        {
            Environment.ExitCode = 1;
        }
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        Console.Error.WriteLine("Matvaretabellen import failed: " + ex.Message);
        Environment.ExitCode = 1;
    }

    return;
}

if (args.Contains("--import-livsmedelsverket"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var importer = scope.ServiceProvider.GetRequiredService<LivsmedelsverketImporter>();
    try
    {
        var result = await importer.ImportOfficialAsync(CancellationToken.None);
        Console.WriteLine(
            $"Livsmedelsverket: {result.Upserted} foods upserted, {result.Retired} retired, {result.Skipped} skipped.");
        Console.WriteLine(result.Coverage);
        Console.WriteLine(result.UsualAmounts);
        Console.WriteLine(Livsmedelsverket.Citation);
        if (result.Upserted == 0)
        {
            Environment.ExitCode = 1;
        }
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        Console.Error.WriteLine("Livsmedelsverket import failed: " + ex.Message);
        Environment.ExitCode = 1;
    }

    return;
}

if (args.Contains("--import-fineli"))
{
    var fileFlag = Array.IndexOf(args, "--file");
    if (fileFlag < 0 || fileFlag + 1 >= args.Length)
    {
        Console.Error.WriteLine("Pass --file with Fineli's open-data zip (the package with 74 components).");
        Environment.ExitCode = 1;
        return;
    }

    await using var scope = app.Services.CreateAsyncScope();
    var importer = scope.ServiceProvider.GetRequiredService<FineliImporter>();
    try
    {
        await using var file = File.OpenRead(args[fileFlag + 1]);
        var result = await importer.ImportFileAsync(file, CancellationToken.None);
        Console.WriteLine(
            $"Fineli: {result.Upserted} foods upserted, {result.Retired} retired, {result.Skipped} skipped.");
        Console.WriteLine(result.Coverage);
        Console.WriteLine(result.UsualAmounts);
        Console.WriteLine(Fineli.Citation);
        if (result.Upserted == 0)
        {
            Environment.ExitCode = 1;
        }
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        Console.Error.WriteLine("Fineli import failed: " + ex.Message);
        Environment.ExitCode = 1;
    }

    return;
}

if (args.Contains("--import-usda"))
{
    var fileFlag = Array.IndexOf(args, "--file");
    if (fileFlag < 0 || fileFlag + 1 >= args.Length)
    {
        Console.Error.WriteLine("Pass --file with FoodData Central's SR Legacy JSON zip.");
        Environment.ExitCode = 1;
        return;
    }

    await using var scope = app.Services.CreateAsyncScope();
    var importer = scope.ServiceProvider.GetRequiredService<UsdaImporter>();
    try
    {
        await using var file = File.OpenRead(args[fileFlag + 1]);
        var result = await importer.ImportFileAsync(file, CancellationToken.None);
        Console.WriteLine(
            $"USDA SR Legacy: {result.Upserted} foods upserted, {result.Retired} retired, {result.Skipped} skipped.");
        Console.WriteLine(result.Coverage);
        Console.WriteLine(result.UsualAmounts);
        Console.WriteLine(Usda.Citation);
        if (result.Upserted == 0)
        {
            Environment.ExitCode = 1;
        }
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        Console.Error.WriteLine("USDA import failed: " + ex.Message);
        Environment.ExitCode = 1;
    }

    return;
}

if (args.Contains("--import-kassalapp"))
{
    var dryRun = args.Contains("--dry-run");
    var fileFlag = Array.IndexOf(args, "--file");
    if (fileFlag < 0 || fileFlag + 1 >= args.Length)
    {
        Console.Error.WriteLine("Pass --file with a Kassalapp JSON or JSONL file.");
        Environment.ExitCode = 1;
        return;
    }

    await using var scope = app.Services.CreateAsyncScope();
    var importer = scope.ServiceProvider.GetRequiredService<KassalappImporter>();
    try
    {
        await using var file = File.OpenRead(args[fileFlag + 1]);
        var report = await importer.ImportFileAsync(file, dryRun, CancellationToken.None);
        Console.WriteLine(Kassalapp.Citation);
        Console.WriteLine(
            $"Kassalapp: complete={report.Complete} dryRun={report.DryRun} sha256={report.Sha256} rows={report.RowsRead} accepted={report.Accepted} upserted={report.Upserted} unchanged={report.Unchanged} reconfirm={report.Reconfirm}.");
        Console.WriteLine(report.Coverage);
        Console.WriteLine(report.UsualAmounts);
        foreach (var reason in report.SkipReasons.OrderBy(pair => pair.Key))
        {
            if (reason.Key == "rows")
            {
                continue;
            }

            Console.WriteLine($"  skipped {reason.Key}: {reason.Value}");
        }

        if (!report.Complete || report.Accepted == 0)
        {
            Environment.ExitCode = 1;
        }
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        Console.Error.WriteLine("Kassalapp import failed: " + ex.Message);
        Environment.ExitCode = 1;
    }

    return;
}

if (args.Contains("--backfill-food-aliases"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    var aliases = await FoodAliasCatalogue.ApplyAsync(db, CancellationToken.None);
    Console.WriteLine(
        $"Food aliases lexicon v{FoodAliasLexicon.Current.Version}: {aliases.Inserted} added, {aliases.AlreadyPresent} already present, {aliases.Skipped} explicit seeds skipped, {aliases.Considered} catalogue foods checked.");
    return;
}

if (args.Contains("--backfill-food-measures"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    var measures = await FoodMeasures.ApplyAsync(db, null, CancellationToken.None);
    await UsualAmounts.ApplyAsync(db, dryRun: false, CancellationToken.None);
    Console.WriteLine(
        $"Food measures v{FoodMeasures.Current.Version}: {measures.Updated} rows given measures, {measures.AlreadyPresent} already had them, {measures.Renamed} skipped because the name changed, {measures.Missing} not in the database.");
    return;
}

if (args.Contains("--fill-usual-amounts"))
{
    var dryRun = args.Contains("--dry-run");
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    var report = await UsualAmounts.ApplyAsync(db, dryRun, CancellationToken.None);
    Console.WriteLine(report);
    if (dryRun)
    {
        Console.WriteLine("Dry run: nothing was saved.");
    }

    return;
}

app.Run();

public partial class Program
{
}
