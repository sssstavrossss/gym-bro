using System.Net;
using System.Security.Cryptography;
using GymBro.Api.Foods;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Testcontainers.PostgreSql;

namespace GymBro.Api.Tests;

public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    /// <summary>Where AIs reach the app from the internet. A request to this host arrives on the port behind it.</summary>
    public const string AiUrl = "https://ai.gymbro.example";

    public const string AppUrl = "https://app.gymbro.example";

    /// <summary>Who may connect an AI by signing in.</summary>
    public const string AiTester = "tester@example.com";

    private const int AiPort = 8101;

    private PostgreSqlContainer? _postgres;
    private int _disposed;

    public ManualTimeProvider Clock { get; } = new();

    /// <summary>An address on the internet for one caller, so it can't use up another's tries.</summary>
    public static string NewAddress() => new IPAddress(RandomNumberGenerator.GetBytes(16)).ToString();

    public StubOpenFoodFacts Off { get; } = new();

    public ApiFactory()
    {
        Environment.SetEnvironmentVariable("ASPNETCORE_ENVIRONMENT", "Testing");
    }

    public async Task InitializeAsync()
    {
        _postgres = new PostgreSqlBuilder("postgres:17")
            .WithDatabase("gymbro")
            .WithUsername("gymbro")
            .WithPassword("gymbro")
            .Build();
        await _postgres.StartAsync();

        var port = _postgres.GetMappedPublicPort(5432).ToString();
        Environment.SetEnvironmentVariable("Database__Provider", "postgres");
        Environment.SetEnvironmentVariable("Postgres__Host", _postgres.Hostname);
        Environment.SetEnvironmentVariable("Postgres__Port", port);
        Environment.SetEnvironmentVariable("Postgres__Database", "gymbro");
        Environment.SetEnvironmentVariable("Postgres__Username", "gymbro");
        Environment.SetEnvironmentVariable("Postgres__Password", "gymbro");
        Environment.SetEnvironmentVariable("Entra__TenantSubdomain", "test-tenant");
        Environment.SetEnvironmentVariable("Entra__TenantId", "11111111-1111-1111-1111-111111111111");
        Environment.SetEnvironmentVariable("Entra__SpaClientId", "22222222-2222-2222-2222-222222222222");
        Environment.SetEnvironmentVariable("Entra__ApiClientId", "33333333-3333-3333-3333-333333333333");
        Environment.SetEnvironmentVariable("Foods__OpenFoodFactsUserAgent", "GymBroTests/1.0 (api tests)");
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("AiSignIn:PublicUrl", AiUrl);
        builder.UseSetting("AiSignIn:AppUrl", AppUrl);
        builder.UseSetting("AiSignIn:Accounts", AiTester);
        builder.UseSetting("AiSignIn:Port", AiPort.ToString());
        if (_postgres is not null)
        {
            builder.UseSetting("Database:Provider", "postgres");
            builder.UseSetting("Postgres:Host", _postgres.Hostname);
            builder.UseSetting("Postgres:Port", _postgres.GetMappedPublicPort(5432).ToString());
            builder.UseSetting("Postgres:Database", "gymbro");
            builder.UseSetting("Postgres:Username", "gymbro");
            builder.UseSetting("Postgres:Password", "gymbro");
            builder.UseSetting("Foods:OpenFoodFactsUserAgent", "GymBroTests/1.0 (api tests)");
        }

        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<TimeProvider>();
            services.AddSingleton<TimeProvider>(Clock);
            services.RemoveAll<IOpenFoodFactsClient>();
            services.AddSingleton<IOpenFoodFactsClient>(Off);
            services.AddSingleton<IStartupFilter, Ports>();

            services.AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = TestAuthHandler.SchemeName;
                options.DefaultChallengeScheme = TestAuthHandler.SchemeName;
            }).AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, _ => { });
        });
    }

    /// <summary>The test server has no ports, so the host stands in for the one a request would have come in on.</summary>
    private sealed class Ports : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((http, rest) =>
            {
                http.Connection.LocalPort = http.Request.Host.Host == new Uri(AiUrl).Host ? AiPort : 8100;
                return rest(http);
            });
            next(app);
        };
    }

    async Task IAsyncLifetime.DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 1)
        {
            return;
        }

        await base.DisposeAsync();
        if (_postgres is not null)
        {
            await _postgres.DisposeAsync();
        }
    }
}

public sealed class StubOpenFoodFacts : IOpenFoodFactsClient
{
    public int Calls { get; set; }

    public int ProductCalls { get; set; }

    public string? LastQuery { get; set; }

    public string? LastCode { get; set; }

    public OffStatus Status { get; set; } = OffStatus.Ok;

    public OffStatus ProductStatus { get; set; } = OffStatus.Ok;

    public int MissingKcal { get; set; }

    public IReadOnlyList<ParsedFood> Foods { get; set; } = [];

    public ParsedFood? Product { get; set; }

    public Task<OffSearchOutcome> SearchAsync(string query, CancellationToken cancellationToken)
    {
        Calls++;
        LastQuery = query;
        return Task.FromResult(new OffSearchOutcome(Status, Foods, MissingKcal));
    }

    public Task<OffProductOutcome> GetProductAsync(string code, CancellationToken cancellationToken)
    {
        ProductCalls++;
        LastCode = code;
        return Task.FromResult(new OffProductOutcome(ProductStatus, ProductStatus == OffStatus.Ok ? Product : null));
    }

    public void Reset()
    {
        Calls = 0;
        ProductCalls = 0;
        LastQuery = null;
        LastCode = null;
        Status = OffStatus.Ok;
        ProductStatus = OffStatus.Ok;
        MissingKcal = 0;
        Foods = [];
        Product = null;
    }
}

[CollectionDefinition(ApiCollection.Name)]
public sealed class ApiCollection : ICollectionFixture<ApiFactory>
{
    public const string Name = "api";
}
