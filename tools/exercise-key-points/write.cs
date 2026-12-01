#:project ../../backend/GymBro.Api/GymBro.Api.csproj
#:property PublishAot=false
// The API project's packages pull these older builds, which NuGet audit flags. Pin the patched ones.
#:package Newtonsoft.Json@13.0.4
#:package System.Security.Cryptography.Xml@10.0.13

// Writes the key points on each exercise's how-to card (README → Exercise library → Key points): 3 or 4 short
// cues per exercise, from its steps, into backend/GymBro.Api/Training/exercise-key-points.json. The file is
// reviewed and committed; the app never calls Claude for them. Exercises already in the file are kept, so a run
// that stops can be run again, and --only rewrites the ones named.
//
// It calls the real Claude API and is never part of CI.
//
//   dotnet run tools/exercise-key-points/write.cs -- [--only id,id] [--batch 15]
//
// ANTHROPIC_API_KEY  the key (required).
// KEY_POINTS_MODEL   the model, when not claude-opus-5-5.

using System.Text.Json;
using Anthropic;
using Anthropic.Models.Messages;
using GymBro.Api.Describe;
using GymBro.Api.Training;

var key = Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY") ?? "";
if (key.Length == 0)
{
    Console.Error.WriteLine("ANTHROPIC_API_KEY is not set. This calls the real Claude API.");
    return 2;
}

var model = Environment.GetEnvironmentVariable("KEY_POINTS_MODEL") is { Length: > 0 } named ? named : "claude-opus-5-5";
var only = Argument("--only")?.Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet() ?? [];
var batch = int.TryParse(Argument("--batch"), out var size) ? size : 15;
var path = Path.GetFullPath("backend/GymBro.Api/Training/exercise-key-points.json");
var kept = File.Exists(path)
    ? JsonSerializer.Deserialize<SortedDictionary<string, List<string>>>(File.ReadAllText(path)) ?? new(StringComparer.Ordinal)
    : new SortedDictionary<string, List<string>>(StringComparer.Ordinal);

var todo = ExerciseCatalog.Current.All
    .Where(item => item.Instructions.Count > 0 && (only.Count > 0 ? only.Contains(item.Id) : !kept.ContainsKey(item.Id)))
    .ToList();
Console.WriteLine($"{todo.Count} exercises to write, {kept.Count} kept, model {model}.");

const string Brief = """
    You write the key points on an exercise's how-to card in a gym app. They sit at the top of the card, above the
    muscles and a how-to video, and are read at a glance between sets, on a phone.

    For each exercise, write 3 or 4 key points from its steps:
    - The few things that make the rep right and safe: the setup, then the movement, then the one mistake to avoid.
      For a stretch or hold: the position, what to feel, and how long or how far to go.
    - Each is one short line, at most 70 characters, written as an instruction or a plain description
      ("Bar across the upper back, just below the neck"; "Drive up through the whole foot, chest up").
    - No full stop at the end. No numbering, no "Tip:", no emojis, no exclamation marks.
    - Plain, everyday English that a beginner understands. Name a muscle only when it helps.
    - Use only what the steps say or what is standard, well-established coaching for that exercise. Never add a
      number of sets, reps, a weight or a breathing count the steps don't give. Nothing medical.
    - Metric only: centimetres and metres, never inches or feet. A range uses an en dash: "10–20 seconds".
    - Don't repeat the exercise's name.

    Answer with every exercise you were given, by its id.
    """;

var schema = ClaudeAsk.Schema("""
    {
      "type": "object",
      "properties": {
        "exercises": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "id": { "type": "string" },
              "points": { "type": "array", "items": { "type": "string" } }
            },
            "required": ["id", "points"],
            "additionalProperties": false
          }
        }
      },
      "required": ["exercises"],
      "additionalProperties": false
    }
    """);

var client = new AnthropicClient { ApiKey = key };
long input = 0, output = 0;
var problems = new List<string>();
foreach (var chunk in todo.Chunk(batch))
{
    var asked = chunk.Select(item => new
    {
        id = item.Id,
        name = item.Name,
        equipment = item.Equipment,
        category = item.Category,
        mainMuscles = item.PrimaryMuscles,
        steps = item.Instructions,
    });
    Message? response = null;
    for (var attempt = 1; attempt <= 3 && response is null; attempt++)
    {
        try
        {
            response = await client.Messages.Create(new MessageCreateParams
            {
                Model = model,
                MaxTokens = 8000,
                System = Brief,
                Messages = [new UserMessageParam { Content = JsonSerializer.Serialize(asked) }],
                OutputConfig = new OutputConfig { Format = new JsonOutputFormat { Schema = schema } },
            });
        }
        catch (Exception ex) when (attempt < 3)
        {
            Console.Error.WriteLine($"Attempt {attempt} failed ({ex.GetType().Name}); trying again.");
            await Task.Delay(TimeSpan.FromSeconds(5 * attempt));
        }
    }

    input += response!.Usage.InputTokens;
    output += response.Usage.OutputTokens;
    var text = string.Concat(response.Content.Select(block => block.Value).OfType<TextBlock>().Select(block => block.Text));
    using var document = JsonDocument.Parse(text);
    var answered = document.RootElement.GetProperty("exercises").EnumerateArray()
        .ToDictionary(item => item.GetProperty("id").GetString()!, item => item.GetProperty("points").EnumerateArray().Select(point => point.GetString()!.Trim()).ToList());
    foreach (var item in chunk)
    {
        if (!answered.TryGetValue(item.Id, out var points))
        {
            problems.Add($"{item.Id}: missing");
            continue;
        }

        var bad = Check(points);
        if (bad is not null)
        {
            problems.Add($"{item.Id}: {bad}");
            continue;
        }

        kept[item.Id] = points;
    }

    // Saved after every call, so a stop loses at most one.
    File.WriteAllText(path, JsonSerializer.Serialize(kept, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }) + "\n");
    Console.WriteLine($"{kept.Count} kept ({input:N0} in, {output:N0} out tokens so far).");
}

foreach (var problem in problems)
{
    Console.WriteLine($"Not kept: {problem}");
}

return problems.Count == 0 ? 0 : 1;

static string? Check(List<string> points)
{
    if (points.Count is < 3 or > 4) return $"{points.Count} points";
    foreach (var point in points)
    {
        if (point.Length is < 8 or > 80) return $"a point of {point.Length} characters";
        if (point.EndsWith('.') || point.Contains('!')) return "punctuation";
    }

    return null;
}

string? Argument(string name)
{
    var at = Array.IndexOf(args, name);
    return at >= 0 && at + 1 < args.Length ? args[at + 1] : null;
}
