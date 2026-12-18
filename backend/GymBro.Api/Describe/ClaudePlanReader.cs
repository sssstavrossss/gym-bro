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

    /// <summary>The longest answer: 7 workouts of 15 exercises fit in about a quarter of it, 30 weeks of 4 runs in about half.</summary>
    public const int MaxTokens = 16384;

    private const string Instructions = """
        You read a training plan someone wants to follow, so an app can set it up for them. It may be typed
        or pasted from a website, photos of its pages, or a PDF, in English or another language. The kind of
        plan they picked comes first: Gym (weights), Hybrid (weights and running, like Hyrox), Cardio
        (runs, rides, rows and swims) or Mobility (stretches and holds).

        Give the plan's ordinary week:
        - Each different workout once, in the order the plan does them. "Day 1, Day 2, Day 3" are three
          workouts; "Upper A, Lower A, Upper B, Lower B" are four. A workout repeated in the week ("A, B, A")
          is given once.
        - When the plan's weeks differ (week 1, week 2...) and it isn't a Cardio plan, give week 1's
          workouts, and add a notKept line of kind "weeks".
        - Leave out warm-ups and cool-downs given as their own section ("warm-up: 5 min bike"); the app adds its
          own.

        A Cardio plan whose weeks differ (a couch to 5K, a 10K or half marathon plan) is followed week by week,
        so give every week in weeks, and:
        - workouts: one for each session of its fullest week, in order, even when they're the same ("Run 1",
          "Run 2", "Run 3"; or "Easy run", "Tempo", "Cross-train", "Long run"). Rest days aren't workouts;
          a cross-training or walking day is one, with its own exercise.
        - warmUpMinutes: when every session starts with the same brisk walk or easy jog ("5 min brisk walk"),
          its minutes, and leave it out of the sessions. Else null.
        - weeks: each week in order, every week the plan has. For each:
          - easier: true for a lighter week, a cutback or recovery week, or a taper before the race.
          - sessions: in order. For each:
            - workout: its place in workouts, from 0.
            - name: as the plan names it, short ("Long run"), or "".
            - minutes: how long it takes without the warm-up, when the plan says or it adds up ("20 min run"
              is 20), else null.
            - km: its distance in km when the plan gives one (miles times 1.609, to 0.1: "4 miles" is 6.4),
              else null.
            - reps and parts: runs and walks in turn. "8 x (1 min run, 1.5 min walk)" is reps 8 and parts
              [{run: 1, walk: 1.5}]; "run 3, walk 1.5, run 5, walk 2.5, run 3" is reps null and parts [{run: 3,
              walk: 1.5}, {run: 5, walk: 2.5}, {run: 3, walk: null}]; "25 min run" is parts [{run: 25,
              walk: null}]. Minutes, halves as 0.5. [] for a run given by distance or effort only, a ride
              or a swim.
            - words: what the plan says that the rest can't, in its words, short ("10 min easy, 25 min at
              half-marathon pace, 10 min easy", "6 x 400 m fast, 400 m jog", "hills"), with its minutes. ""
              when minutes, km and parts say it.
            - race: true for the race the plan ends with ("Race day: 21.1 km"), else false.
          A cool-down walk after every session is left out, and so are rest days.
        For any other plan, warmUpMinutes is null and weeks is [].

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
          - weeks: weeks that change, beyond the first (not for a Cardio plan with weeks).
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
            item.GetProperty("words").GetString() ?? ""))],
        json.TryGetProperty("warmUpMinutes", out _) ? Number(json, "warmUpMinutes") : null,
        json.TryGetProperty("weeks", out var weeks) && weeks.ValueKind == JsonValueKind.Array
            ? [.. weeks.EnumerateArray().Select(week => new ReadWeek(
                week.GetProperty("easier").GetBoolean(),
                [.. week.GetProperty("sessions").EnumerateArray().Select(item => new ReadSession(
                    Number(item, "workout") ?? -1,
                    item.GetProperty("name").GetString() ?? "",
                    Number(item, "minutes"),
                    Decimal(item, "km"),
                    Number(item, "reps"),
                    [.. item.GetProperty("parts").EnumerateArray().Select(part => new RunPart(Decimal(part, "run") ?? 0, Decimal(part, "walk")))],
                    item.GetProperty("words").GetString() ?? "",
                    item.GetProperty("race").GetBoolean()))]))]
            : null);

    private static decimal? Decimal(JsonElement json, string name) =>
        json.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number) ? number : null;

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
            },
            "warmUpMinutes": { "type": ["integer", "null"] },
            "weeks": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "easier": { "type": "boolean" },
                  "sessions": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "workout": { "type": "integer" },
                        "name": { "type": "string" },
                        "minutes": { "type": ["integer", "null"] },
                        "km": { "type": ["number", "null"] },
                        "reps": { "type": ["integer", "null"] },
                        "parts": {
                          "type": "array",
                          "items": {
                            "type": "object",
                            "properties": {
                              "run": { "type": "number" },
                              "walk": { "type": ["number", "null"] }
                            },
                            "required": ["run", "walk"],
                            "additionalProperties": false
                          }
                        },
                        "words": { "type": "string" },
                        "race": { "type": "boolean" }
                      },
                      "required": ["workout", "name", "minutes", "km", "reps", "parts", "words", "race"],
                      "additionalProperties": false
                    }
                  }
                },
                "required": ["easier", "sessions"],
                "additionalProperties": false
              }
            }
          },
          "required": ["name", "weekdays", "workouts", "notKept", "warmUpMinutes", "weeks"],
          "additionalProperties": false
        }
        """);
}
