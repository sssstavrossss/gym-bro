using System.Text.Json;
using System.Text.Json.Nodes;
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

    private const string Page = "text/html;profile=mcp-app";

    private static readonly Lazy<string> WeekPage = new(() => Read("week.html"));

    [McpServerResource(UriTemplate = Week, Name = "week_card", Title = "Week card", MimeType = Page)]
    public static TextResourceContents WeekCard() => new()
    {
        Uri = Week,
        MimeType = Page,
        Text = WeekPage.Value,
        // The card draws its own edge and corners.
        Meta = new JsonObject { ["ui"] = new JsonObject { ["prefersBorder"] = false } },
    };

    /// <summary>An answer for the AI to read, and the same one for the card to draw.</summary>
    public static CallToolResult Show<T>(T answer) where T : AiAnswer => new()
    {
        Content = [new TextContentBlock { Text = JsonSerializer.Serialize(answer, AiServer.Json) }],
        StructuredContent = JsonSerializer.SerializeToElement(answer, AiServer.Json),
    };

    private static string Read(string file)
    {
        using var stream = typeof(AiCards).Assembly.GetManifestResourceStream($"GymBro.Api.Ai.cards.{file}")
            ?? throw new InvalidOperationException($"The card {file} isn't in the build.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
