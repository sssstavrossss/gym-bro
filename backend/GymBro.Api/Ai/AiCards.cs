using System.Text.Json;
using System.Text.Json.Nodes;
using ModelContextProtocol;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace GymBro.Api.Ai;

/// <summary>
/// The cards a chat can show (README → Connected AIs → Cards): pages made by <c>npm run cards</c>, with nobody's data
/// in them. A tool names its card, and the chat gives the card that tool's answer. Chats keep a card's address, so it
/// never changes.
/// </summary>
[McpServerResourceType]
public sealed class AiCards
{
    public const string Week = "ui://gym-bro/week";

    public const string Plan = "ui://gym-bro/plan";

    public const string Swap = "ui://gym-bro/swap";

    public const string Meal = "ui://gym-bro/meal";

    public const string WeighIn = "ui://gym-bro/weigh-in";

    private const string Page = "text/html;profile=mcp-app";

    private static readonly Lazy<string> WeekPage = new(() => Read("week.html"));

    private static readonly Lazy<string> PlanPage = new(() => Read("plan.html"));

    private static readonly Lazy<string> SwapPage = new(() => Read("swap.html"));

    private static readonly Lazy<string> MealPage = new(() => Read("meal.html"));

    private static readonly Lazy<string> WeighInPage = new(() => Read("weighIn.html"));

    [McpServerResource(UriTemplate = Week, Name = "week_card", Title = "Week card", MimeType = Page)]
    public static TextResourceContents WeekCard() => Card(Week, WeekPage);

    [McpServerResource(UriTemplate = Plan, Name = "plan_card", Title = "Plan card", MimeType = Page)]
    public static TextResourceContents PlanCard() => Card(Plan, PlanPage);

    [McpServerResource(UriTemplate = Swap, Name = "swap_card", Title = "Swap card", MimeType = Page)]
    public static TextResourceContents SwapCard() => Card(Swap, SwapPage);

    [McpServerResource(UriTemplate = Meal, Name = "meal_card", Title = "Meal card", MimeType = Page)]
    public static TextResourceContents MealCard() => Card(Meal, MealPage);

    [McpServerResource(UriTemplate = WeighIn, Name = "weigh_in_card", Title = "Weigh-in card", MimeType = Page)]
    public static TextResourceContents WeighInCard() => Card(WeighIn, WeighInPage);

    /// <summary>An answer for the AI to read, and the same one for the card to draw. <paramref name="drawn"/> is for a card that draws more than an AI has use for.</summary>
    public static CallToolResult Show<T>(T answer, T? drawn = null) where T : AiAnswer => new()
    {
        Content = [new TextContentBlock { Text = JsonSerializer.Serialize(answer, AiServer.Json) }],
        StructuredContent = JsonSerializer.SerializeToElement(drawn ?? answer, AiServer.Json),
    };

    /// <summary>
    /// The tools as each AI gets them. In a chat with cards a tool that changes something is for the card alone, so it
    /// takes the person's own tap. Elsewhere the AI has it, and asks first.
    /// </summary>
    public static McpRequestHandler<ListToolsRequestParams, ListToolsResult> Tools(McpRequestHandler<ListToolsRequestParams, ListToolsResult> next) =>
        async (context, cancellationToken) =>
        {
            var list = await next(context, cancellationToken);
            if (AiCaller.IsWithCards(context.User))
            {
                list.Tools = [.. list.Tools.Select(tool => tool.Annotations?.ReadOnlyHint == false ? ForCards(tool) : tool)];
            }

            return list;
        };

    /// <summary>A copy: the tool itself is the same one for everybody.</summary>
    private static Tool ForCards(Tool tool)
    {
        var copy = JsonSerializer.SerializeToElement(tool, McpJsonUtilities.DefaultOptions).Deserialize<Tool>(McpJsonUtilities.DefaultOptions)!;
        copy.Meta = new JsonObject { ["ui"] = new JsonObject { ["visibility"] = new JsonArray("app") } };
        return copy;
    }

    private static TextResourceContents Card(string address, Lazy<string> page) => new()
    {
        Uri = address,
        MimeType = Page,
        Text = page.Value,
        // The card draws its own edge and corners.
        Meta = new JsonObject { ["ui"] = new JsonObject { ["prefersBorder"] = false } },
    };

    private static string Read(string file)
    {
        using var stream = typeof(AiCards).Assembly.GetManifestResourceStream($"GymBro.Api.Ai.cards.{file}")
            ?? throw new InvalidOperationException($"The card {file} isn't in the build.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
