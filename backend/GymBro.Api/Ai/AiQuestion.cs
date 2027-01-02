using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using ModelContextProtocol;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace GymBro.Api.Ai;

/// <summary>How the person says yes to a change, which goes by the app they talk to their AI in.</summary>
public enum AiYes
{
    /// <summary>To the AI. Gym Bro can't check that one, so it's only for an app that can't do better.</summary>
    InWords,

    /// <summary>With the button on our card.</summary>
    OnCard,

    /// <summary>In a window of the app itself, with our question in it.</summary>
    InApp,
}

/// <summary>
/// Asking the person in the app itself (an MCP elicitation), for an app that shows no cards (README → Connected AIs).
/// A tool answers with a question, the app puts it to the person, and calls the tool again with what they said. The AI
/// doesn't see the question and can't answer it. That the person did, and not the app for them, rests on the app.
/// </summary>
public static class AiQuestion
{
    public const string LogMeal = "ask_to_log_meal";

    public const string LogWeighIn = "ask_to_log_weigh_in";

    public const string SavePlan = "ask_to_save_plan";

    public const string SaveSwap = "ask_to_save_swap";

    /// <summary>The tools that ask. Only an app that can ask gets them.</summary>
    public static readonly IReadOnlySet<string> Tools = new HashSet<string> { LogMeal, LogWeighIn, SavePlan, SaveSwap };

    private const string Yes = "yes";

    /// <summary>Whether an app can put a question to the person. One that names no kind of question means this kind.</summary>
    public static bool IsPossible(McpServer app) =>
        app.IsMrtrSupported && app.ClientCapabilities?.Elicitation is { } asking && (asking.Form is not null || asking.Url is null);

    /// <summary>
    /// Asks the question, and does <paramref name="yes"/> once the person agreed to it. An answer counts only for the
    /// very question it was given to: when that has changed since, as by another meal in between, they're asked again.
    /// </summary>
    /// <param name="question">Null when there's nothing to say yes to. Then <paramref name="standing"/> is the answer.</param>
    public static async Task<CallToolResult> AskAsync(
        RequestContext<CallToolRequestParams> call, string? question, CallToolResult standing, Func<Task<CallToolResult>> yes)
    {
        if (question is null)
        {
            return standing;
        }

        if (!IsPossible(call.Server))
        {
            throw new McpException("This app can't ask them, so nothing was changed. They do it in Gym Bro.");
        }

        question = Plain(question);
        var asked = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(question)));
        if (call.Params is not { RequestState: { } state, InputResponses: { } answers } || state != asked
            || !answers.TryGetValue(Yes, out var answer) || answer.Deserialize(InputResponse.ElicitResultJsonTypeInfo) is not { } said)
        {
            throw new InputRequiredException(
                new Dictionary<string, InputRequest> { [Yes] = InputRequest.ForElicitation(new ElicitRequestParams { Message = question, RequestedSchema = new() }) },
                asked);
        }

        return said switch
        {
            { IsAccepted: true } => await yes(),
            { Action: "decline" } => Nothing("They said no, so nothing was changed. Ask what they want instead."),
            _ => Nothing("They gave no answer, so nothing was changed. Ask again only when they want it. If they saw no question, it can't be done from here, and nothing of it waits in Gym Bro: they put it in there themselves."),
        };
    }

    /// <summary>The question before something goes out of the log again.</summary>
    /// <param name="says">What is said about it there: that it's in the log, and what undo does. The question needs the second only.</param>
    public static string Undo(string what, string? says) => $"Undo {what}? {says?.Replace("In your log. ", "")}";

    /// <summary>Names can be very long, and an app shows only so much of a question.</summary>
    public static string Short(string name)
    {
        if (name.Length <= AiLimits.NameInQuestion)
        {
            return name;
        }

        var end = AiLimits.NameInQuestion - 1;
        // An emoji is two of these, and half of one can't be shown.
        return $"{name[..(char.IsHighSurrogate(name[end - 1]) ? end - 1 : end)].TrimEnd()}…";
    }

    /// <summary>Without what isn't text, which a name can hold: a terminal acts on some of it, and some turns the line around.</summary>
    private static string Plain(string question) =>
        string.Concat(question.EnumerateRunes().Where(rune => Rune.GetUnicodeCategory(rune) is not (UnicodeCategory.Control or UnicodeCategory.Format)));

    private static CallToolResult Nothing(string says) => new() { Content = [new TextContentBlock { Text = says }] };
}
