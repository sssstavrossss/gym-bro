using System.Text.Json;
using Anthropic.Models.Messages;
using GymBro.Api.Training;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Describe;

/// <summary>
/// <see cref="IPlanReader"/> on the Claude API: one call with the plan (its words, photos of its pages or a PDF), the
/// kind it's for and the library's exercise ids, and a schema for its workouts and what isn't kept. The model is
/// <see cref="DescribeOptions.PlanModel"/>, the cheapest one the local eval (tools/plan-eval) found reads plans
/// right, with more time than Describe's short questions.
/// </summary>
public sealed class ClaudePlanReader(ClaudeAsk claude, IOptions<DescribeOptions> options) : IPlanReader
{
    public string Name => options.Value.PlanModel;

    /// <summary>The longest answer: 7 workouts of 15 exercises fit in about half of it.</summary>
    public const int MaxTokens = 8192;

    private const string Instructions = """
        You read a training plan someone wants to follow, so an app can set it up for them. It may be typed
        or pasted from a website, photos of its pages, or a PDF, in English or another language. The kind of
        plan they picked comes first: Gym (weights), Hybrid (weights and running, like Hyrox), Cardio
        (runs, rides, rows and swims) or Mobility (stretches and holds).

        Give the plan's ordinary week:
        - Each different workout once, in the order the plan does them. "Day 1, Day 2, Day 3" are three
          workouts; "Upper A, Lower A, Upper B, Lower B" are four. A workout repeated in the week ("A, B, A")
          is given once.
        - When the plan's weeks differ (week 1, week 2...), give week 1's workouts, and add a notKept line of
          kind "weeks".
        - Leave out warm-ups and cool-downs given as their own section ("warm-up: 5 min bike"); the app adds its
          own.

        - name: the plan's name when it gives one, short (at most 30 characters), else "".
        - weekdays: the days of the week it trains on, 0 = Monday to 6 = Sunday, when it names them
          ("Mon/Wed/Fri" is [0, 2, 4]). [] when it doesn't.
        - workouts: for each:
          - name: the workout's name as the plan gives it, short ("Upper A", "Push", "Day 1"), or "".
          - minutes: how long the plan says it takes, or null.
          - exercises: in order. A Cardio session ("easy run 40 min") is one exercise. For each:
            - name: the exercise as the plan writes it, short ("Incline DB press").
            - exerciseId: the id of this exercise, copied exactly from the list below. Pick the plainest
              match: bench press → barbell-bench-press-medium-grip, back squat → barbell-squat, pull-ups →
              pullups, overhead press → standing-military-press, RDL → romanian-deadlift, lat pulldown →
              wide-grip-lat-pulldown, glute bridge → barbell-glute-bridge, running → run. Every id you give
              must be a whole line of the list; use "" when nothing in the list is this exercise.
            - superset: true when it is done as a superset or circuit with the exercise before it ("A1/A2",
              "superset with"). The first exercise of a superset is false.
            - sets: how many sets ("3x8" is 3), or null when the plan doesn't say. For warm-up sets plus
              working sets ("2 warm-up, 3x5"), give the working sets.
            - repsLow, repsHigh: the reps. "8" is 8 and 8; "6-8" is 6 and 8; "AMRAP" or "to failure" is
              null and null. When sets differ ("5/3/1", "12, 10, 8"), the lowest and highest.
            - seconds: a hold's or a timed piece's length in seconds ("30 s plank" is 30, "20 min" is 1200),
              or null.
            - metres: a distance in metres ("5 km" is 5000, "400 m" is 400, "1 mile" is 1609), or null.
            - restSeconds: the rest the plan gives after each set ("2 min" is 120, "90 s" is 90), or null.
        - notKept: what the plan says that the app doesn't keep, one line for each, in a few words in
          English that quote the plan ("RPE 8 on the last set", "add 2.5 kg a week"). Its kind:
          - load: weights, percentages, RPE or RIR for its sets.
          - progression: how to add weight, reps or sets over the weeks.
          - deload: its own lighter or rest weeks.
          - tempo: tempo or pauses ("3-1-1-0").
          - weeks: weeks that change, beyond the first.
          - notes: anything else about how to do it (cues, form, what to eat).
          Give at most 8. [] when there's nothing.

        Copy what the plan says. Don't add workouts, exercises or numbers it doesn't have, and never give a
        weight. When what you were sent isn't a training plan, give no workouts.

        The exercise ids:
        """;

    // The instructions and every id in the library, one per line. Built once per library.
    private (ExerciseLibrary Library, string Text)? system;

    private string SystemFor(ExerciseLibrary library)
    {
        if (system is { } built && ReferenceEquals(built.Library, library))
        {
            return built.Text;
        }

        var text = Instructions + "\n" + string.Join("\n", library.All.Select(item => item.Id).Order(StringComparer.Ordinal));
        system = (library, text);
        return text;
    }

    public async Task<PlanReading> ReadAsync(PlanSource source, ExerciseLibrary library, MealUsage usage, CancellationToken cancellationToken)
    {
        var json = await claude.AskAsync(
            SystemFor(library),
            Content(source),
            Schema,
            MaxTokens,
            usage,
            cancellationToken,
            model: options.Value.PlanModel,
            wait: TimeSpan.FromSeconds(options.Value.PlanSeconds));
        return Read(json);
    }

    /// <summary>The pages first, then the kind and the words, as Claude reads documents best.</summary>
    public static List<ContentBlockParam> Content(PlanSource source)
    {
        List<ContentBlockParam> blocks = [];
        if (source.Pdf is { } pdf)
        {
            blocks.Add(ClaudeAsk.Pdf(pdf));
        }

        foreach (var photo in source.Photos)
        {
            blocks.Add(ClaudeAsk.Image(photo));
        }

        var kind = source.Kind switch
        {
            PlanKinds.Hybrid => "Hybrid",
            PlanKinds.Cardio => "Cardio",
            PlanKinds.Mobility => "Mobility",
            _ => "Gym",
        };
        var pages = source.Pdf is not null ? "the PDF" : source.Photos.Count == 1 ? "the photo" : source.Photos.Count > 1 ? "the photos" : null;
        var text = source.Text.Trim();
        var ask = $"A {kind} plan."
            + (pages is null ? "" : $" Read the plan in {pages}.")
            + (text.Length == 0 ? "" : pages is null ? $"\n\n{text}" : $" They also wrote:\n\n{text}");
        blocks.Add(new TextBlockParam { Text = ask });
        return blocks;
    }

    public static PlanReading Read(JsonElement json) => new(
        json.GetProperty("name").GetString() ?? "",
        [.. json.GetProperty("weekdays").EnumerateArray().Where(day => day.ValueKind == JsonValueKind.Number).Select(day => day.GetInt32())],
        [.. json.GetProperty("workouts").EnumerateArray().Select(workout => new ReadWorkout(
            workout.GetProperty("name").GetString() ?? "",
            Number(workout, "minutes"),
            [.. workout.GetProperty("exercises").EnumerateArray().Select(item => new ReadExercise(
                item.GetProperty("name").GetString() ?? "",
                item.GetProperty("exerciseId").GetString(),
                item.GetProperty("superset").GetBoolean(),
                Number(item, "sets"),
                Number(item, "repsLow"),
                Number(item, "repsHigh"),
                Number(item, "seconds"),
                Number(item, "metres"),
                Number(item, "restSeconds")))]))],
        [.. json.GetProperty("notKept").EnumerateArray().Select(item => new NotKept(
            item.GetProperty("kind").GetString() ?? "",
            item.GetProperty("words").GetString() ?? ""))]);

    private static int? Number(JsonElement json, string name) =>
        json.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number)
            && number is >= int.MinValue and <= int.MaxValue
            ? (int)Math.Round(number)
            : null;

    private static readonly Dictionary<string, JsonElement> Schema = ClaudeAsk.Schema("""
        {
          "type": "object",
          "properties": {
            "name": { "type": "string" },
            "weekdays": { "type": "array", "items": { "type": "integer" } },
            "workouts": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "name": { "type": "string" },
                  "minutes": { "type": ["integer", "null"] },
                  "exercises": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "name": { "type": "string" },
                        "exerciseId": { "type": "string" },
                        "superset": { "type": "boolean" },
                        "sets": { "type": ["integer", "null"] },
                        "repsLow": { "type": ["integer", "null"] },
                        "repsHigh": { "type": ["integer", "null"] },
                        "seconds": { "type": ["integer", "null"] },
                        "metres": { "type": ["integer", "null"] },
                        "restSeconds": { "type": ["integer", "null"] }
                      },
                      "required": ["name", "exerciseId", "superset", "sets", "repsLow", "repsHigh", "seconds", "metres", "restSeconds"],
                      "additionalProperties": false
                    }
                  }
                },
                "required": ["name", "minutes", "exercises"],
                "additionalProperties": false
              }
            },
            "notKept": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "kind": { "type": "string", "enum": ["load", "progression", "deload", "tempo", "weeks", "notes"] },
                  "words": { "type": "string" }
                },
                "required": ["kind", "words"],
                "additionalProperties": false
              }
            }
          },
          "required": ["name", "weekdays", "workouts", "notKept"],
          "additionalProperties": false
        }
        """);
}
