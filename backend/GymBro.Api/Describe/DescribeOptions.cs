namespace GymBro.Api.Describe;

/// <summary>
/// "Describe a meal" settings. Without an API key the feature is off: the app hides it and the
/// endpoints say it isn't available. Testing and E2e use <see cref="RuleMealModel"/> and never call Claude.
/// </summary>
public sealed class DescribeOptions
{
    public const string SectionName = "Describe";

    public const string DefaultModel = "claude-haiku-5-5";

    public string ApiKey { get; set; } = "";

    public string Model { get; set; } = DefaultModel;

    /// <summary>Descriptions one person can send in 24 hours (<see cref="DescribeQuota"/>). Each one costs two model calls, or three when a food needed a second search.</summary>
    public int DailyLimit { get; set; } = 20;

    /// <summary>
    /// The model that reads a plan for Import a plan (<see cref="ClaudePlanReader"/>). Picked by the eval in
    /// <c>tools/plan-eval</c> (docs/training.md → Importing a plan → Measuring accuracy), the cheapest that read every
    /// plan right: Haiku missed an exercise in a few plans (a Swedish lunge, a rope triceps extension).
    /// </summary>
    public const string DefaultPlanModel = "claude-sonnet-5-5";

    public string PlanModel { get; set; } = DefaultPlanModel;

    /// <summary>How long a plan's read may take, in seconds: a PDF of several pages takes longer than a meal.</summary>
    public int PlanSeconds { get; set; } = 90;

    public bool IsConfigured => !string.IsNullOrWhiteSpace(ApiKey);
}
