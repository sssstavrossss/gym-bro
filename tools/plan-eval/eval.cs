#:project ../../backend/GymBro.Api/GymBro.Api.csproj
#:property PublishAot=false
// The API project's packages pull these older builds, which NuGet audit flags. Pin the patched ones.
#:package Newtonsoft.Json@13.0.4
#:package System.Security.Cryptography.Xml@10.0.13

// Import a plan accuracy check. Sends every plan in cases.json through the real read (Claude, then
// PlanReader.Resolve, as the endpoint does) and scores the draft against what a right reading holds: the workouts,
// the library exercise for each, their numbers, the days and what isn't kept.
//
// It calls the real Claude API and is never part of CI. One call a case. Usage is in docs/training.md under
// "Importing a plan" → "Measuring accuracy".
//
//   dotnet run tools/plan-eval/eval.cs -- [--runs 2] [--only id,id] [--out results.json] [--verbose]
//
// ANTHROPIC_API_KEY  the key (required).
// PLAN_MODEL         the model, when not the app's default (DescribeOptions.PlanModel).

using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using GymBro.Api.Describe;
using GymBro.Api.Training;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

var arguments = EvalArguments.Parse(args);
var key = Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY") ?? "";
if (key.Length == 0)
{
    Console.Error.WriteLine("ANTHROPIC_API_KEY is not set. This check calls the real Claude API.");
    return 2;
}

var options = new DescribeOptions { ApiKey = key };
if (Environment.GetEnvironmentVariable("PLAN_MODEL") is { Length: > 0 } model)
{
    options.PlanModel = model;
}

var casesPath = Path.GetFullPath(arguments.Cases);
var folder = Path.GetDirectoryName(casesPath)!;
var cases = JsonSerializer.Deserialize<List<EvalCase>>(File.ReadAllText(casesPath), Json.Options) ?? [];
if (arguments.Only.Count > 0)
{
    cases = cases.Where(item => arguments.Only.Contains(item.Id)).ToList();
}

var library = ExerciseCatalog.Current;
var settings = TrainingNumbers.Current.Imports;
var reader = new ClaudePlanReader(new ClaudeAsk(Options.Create(options), NullLogger<ClaudeAsk>.Instance), Options.Create(options));

Console.WriteLine($"{cases.Count} cases × {arguments.Runs} run(s), model {options.PlanModel}");
var outcomes = new List<CaseOutcome>();
foreach (var evalCase in cases)
{
    var (source, problem) = Sources.Read(evalCase, folder, settings);
    if (source is null)
    {
        Console.WriteLine($"- {evalCase.Id}: skipped, {problem}");
        continue;
    }

    for (var run = 1; run <= arguments.Runs; run++)
    {
        var usage = new MealUsage();
        var watch = Stopwatch.StartNew();
        ImportDraft? draft = null;
        string? failure = null;
        try
        {
            var reading = await reader.ReadAsync(source, library, usage, CancellationToken.None);
            draft = PlanReader.Resolve(reading, evalCase.Kind, library, settings);
            if (arguments.Verbose)
            {
                // What the model answered that the library doesn't have, before Resolve sets it aside.
                foreach (var item in reading.Workouts.SelectMany(workout => workout.Exercises).Where(item => item.ExerciseId is { Length: > 0 } id && library.Find(id) is null))
                {
                    Console.WriteLine($"    model's id \"{item.ExerciseId}\" for \"{item.Name}\" isn't in the library");
                }
            }
        }
        catch (MealModelException ex)
        {
            failure = ex.Message;
        }

        var outcome = Scoring.Score(evalCase, run, draft, usage, watch.ElapsedMilliseconds, failure);
        outcomes.Add(outcome);
        Console.WriteLine(Report.Line(outcome));
        if (arguments.Verbose && draft is not null)
        {
            Console.WriteLine(Report.Draft(draft));
        }
    }
}

Console.WriteLine();
Console.WriteLine(Report.Summary(outcomes));
if (arguments.Out is { } outPath)
{
    File.WriteAllText(outPath, JsonSerializer.Serialize(outcomes, Json.Options));
    Console.WriteLine($"Wrote {outPath}");
}

return 0;

/// <summary>
/// One plan and what a right reading of it holds. <see cref="Text"/> names a .txt file sent as typed words,
/// <see cref="Photos"/> images and <see cref="Pdf"/> a PDF, all under the cases' folder. A null
/// <see cref="Expect"/> means it isn't a plan.
/// </summary>
sealed record EvalCase(string Id, string Kind, string? Text, IReadOnlyList<string>? Photos, string? Pdf, string? Note, ExpectedPlan? Expect);

/// <summary>Null <see cref="Days"/> leaves the days unscored. Each <see cref="NotKept"/> entry lists kinds any one of which counts.</summary>
sealed record ExpectedPlan(IReadOnlyList<int>? Days, IReadOnlyList<ExpectedWorkout> Workouts, IReadOnlyList<IReadOnlyList<string>>? NotKept);

sealed record ExpectedWorkout(IReadOnlyList<ExpectedExercise> Exercises, int? Minutes);

/// <summary>Any of <see cref="Ids"/> is right. Each number is checked only when given.</summary>
sealed record ExpectedExercise(
    IReadOnlyList<string> Ids,
    int? Sets,
    int? Low,
    int? High,
    int? Seconds,
    int? Metres,
    int? Rest,
    bool? Superset,
    bool Optional);

sealed record CaseOutcome(
    string Id,
    int Run,
    bool NotAPlan,
    bool Right,
    int Workouts,
    int WorkoutsExpected,
    int Found,
    int Required,
    int NumbersRight,
    int NumbersChecked,
    int Extra,
    int NoId,
    bool? DaysRight,
    int NotKeptFound,
    int NotKeptExpected,
    int Calls,
    int InputTokens,
    int OutputTokens,
    long Milliseconds,
    string? Failure,
    IReadOnlyList<string> Notes);

static class Sources
{
    public static (PlanSource? Source, string? Problem) Read(EvalCase evalCase, string folder, ImportSettings settings)
    {
        var text = evalCase.Text is { } textPath ? File.ReadAllText(Path.Combine(folder, textPath)) : "";
        var photos = new List<MealPhoto>();
        foreach (var photoPath in evalCase.Photos ?? [])
        {
            var file = Path.Combine(folder, photoPath);
            var type = file.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png" : "image/jpeg";
            var (photo, error) = MealPhoto.Read(type, Convert.ToBase64String(File.ReadAllBytes(file)));
            if (photo is null)
            {
                return (null, $"{photoPath}: {error}");
            }

            photos.Add(photo);
        }

        byte[]? pdf = null;
        if (evalCase.Pdf is { } pdfPath)
        {
            pdf = File.ReadAllBytes(Path.Combine(folder, pdfPath));
            if (PlanReader.RejectPdf(pdf, settings) is { } error)
            {
                return (null, $"{pdfPath}: {error}");
            }
        }

        return (new PlanSource(evalCase.Kind, text, photos, pdf), null);
    }
}

static class Scoring
{
    public static CaseOutcome Score(EvalCase evalCase, int run, ImportDraft? draft, MealUsage usage, long milliseconds, string? failure)
    {
        var notes = new List<string>();
        var workouts = draft?.Workouts ?? [];
        if (evalCase.Expect is not { } expect)
        {
            if (workouts.Count > 0)
            {
                notes.Add($"read {workouts.Count} workout(s) from what isn't a plan");
            }

            return new CaseOutcome(evalCase.Id, run, true, failure is null && workouts.Count == 0, workouts.Count, 0, 0, 0, 0, 0, 0, 0, null, 0, 0,
                usage.Calls, usage.InputTokens, usage.OutputTokens, milliseconds, failure, notes);
        }

        // Each expected workout pairs with the read one that holds most of its exercises.
        var pairs = Pair(expect.Workouts, workouts);
        int found = 0, required = 0, checkedNumbers = 0, rightNumbers = 0, extra = 0;
        for (var w = 0; w < expect.Workouts.Count; w++)
        {
            var wanted = expect.Workouts[w];
            required += wanted.Exercises.Count(item => !item.Optional);
            if (pairs[w] is not { } index)
            {
                notes.Add($"workout {w + 1} missing");
                continue;
            }

            var read = workouts[index];
            var used = new bool[read.Exercises.Count];
            foreach (var item in wanted.Exercises)
            {
                var at = Enumerable.Range(0, read.Exercises.Count)
                    .FirstOrDefault(i => !used[i] && read.Exercises[i].ExerciseId is { } id && item.Ids.Contains(id), -1);
                if (at < 0)
                {
                    if (!item.Optional)
                    {
                        notes.Add($"{read.Name}: missing {item.Ids[0]}");
                    }

                    continue;
                }

                used[at] = true;
                found += item.Optional ? 0 : 1;
                var got = read.Exercises[at];
                foreach (var (name, want, have) in new (string, object?, object?)[]
                {
                    ("sets", item.Sets, got.Sets),
                    ("low", item.Low, got.RepMin),
                    ("high", item.High, got.RepMax),
                    ("seconds", item.Seconds, got.Seconds),
                    ("metres", item.Metres, got.Metres),
                    ("rest", item.Rest, got.Rest),
                    ("superset", item.Superset, got.Superset),
                })
                {
                    if (want is null)
                    {
                        continue;
                    }

                    checkedNumbers++;
                    if (Equals(want, have))
                    {
                        rightNumbers++;
                    }
                    else
                    {
                        notes.Add($"{read.Name}: {got.ExerciseId} {name} {have?.ToString() ?? "none"}, want {want}");
                    }
                }
            }

            if (wanted.Minutes is { } minutes)
            {
                checkedNumbers++;
                if (read.Minutes == minutes)
                {
                    rightNumbers++;
                }
                else
                {
                    notes.Add($"{read.Name}: minutes {read.Minutes?.ToString() ?? "none"}, want {minutes}");
                }
            }

            for (var i = 0; i < read.Exercises.Count; i++)
            {
                if (!used[i] && read.Exercises[i].ExerciseId is not null)
                {
                    extra++;
                    notes.Add($"{read.Name}: extra {read.Exercises[i].ExerciseId} (\"{read.Exercises[i].Written}\")");
                }
            }
        }

        foreach (var (workout, index) in workouts.Select((item, i) => (item, i)).Where(pair => !pairs.Contains(pair.i)))
        {
            extra += workout.Exercises.Count;
            notes.Add($"extra workout \"{workout.Name}\" ({workout.Exercises.Count} exercises)");
        }

        var noId = workouts.SelectMany(item => item.Exercises).Where(item => item.ExerciseId is null).ToList();
        notes.AddRange(noId.Select(item => $"no library exercise for \"{item.Written}\""));

        bool? daysRight = null;
        if (expect.Days is { } days)
        {
            daysRight = days.SequenceEqual(draft?.Weekdays ?? []);
            if (daysRight == false)
            {
                notes.Add($"days [{string.Join(", ", draft?.Weekdays ?? [])}], want [{string.Join(", ", days)}]");
            }
        }

        var kinds = (draft?.NotKept ?? []).Select(item => item.Kind).ToHashSet();
        var wantedKinds = expect.NotKept ?? [];
        var notKeptFound = wantedKinds.Count(any => any.Any(kinds.Contains));
        notes.AddRange(wantedKinds.Where(any => !any.Any(kinds.Contains)).Select(any => $"not kept: no {string.Join(" or ", any)}"));

        var right = failure is null
            && workouts.Count == expect.Workouts.Count
            && found == required
            && rightNumbers == checkedNumbers
            && extra == 0
            && daysRight != false
            && notKeptFound == wantedKinds.Count;
        return new CaseOutcome(evalCase.Id, run, false, right, workouts.Count, expect.Workouts.Count, found, required, rightNumbers, checkedNumbers,
            extra, noId.Count, daysRight, notKeptFound, wantedKinds.Count, usage.Calls, usage.InputTokens, usage.OutputTokens, milliseconds,
            failure, notes);
    }

    /// <summary>For each expected workout, the index of the read one it pairs with (most shared exercises first), or null.</summary>
    private static int?[] Pair(IReadOnlyList<ExpectedWorkout> expected, IReadOnlyList<ImportedWorkout> read)
    {
        var scores = new List<(int Expected, int Read, int Hits)>();
        for (var e = 0; e < expected.Count; e++)
        {
            for (var r = 0; r < read.Count; r++)
            {
                var hits = expected[e].Exercises.Count(item => read[r].Exercises.Any(got => got.ExerciseId is { } id && item.Ids.Contains(id)));
                scores.Add((e, r, hits));
            }
        }

        var pairs = new int?[expected.Count];
        var taken = new HashSet<int>();
        // Ties keep the plan's order: the nearest position first.
        foreach (var (e, r, _) in scores.OrderByDescending(item => item.Hits).ThenBy(item => Math.Abs(item.Expected - item.Read)))
        {
            if (pairs[e] is null && !taken.Contains(r))
            {
                pairs[e] = r;
                taken.Add(r);
            }
        }

        return pairs;
    }
}

static class Report
{
    public static string Line(CaseOutcome outcome)
    {
        var status = outcome.Failure is { } failure
            ? $"FAILED {failure}"
            : outcome.NotAPlan
                ? outcome.Right ? "ok (not a plan, nothing read)" : "WRONG (read workouts from what isn't a plan)"
                : $"{(outcome.Right ? "ok" : "off")}: workouts {outcome.Workouts}/{outcome.WorkoutsExpected}, exercises {outcome.Found}/{outcome.Required}, "
                  + $"numbers {outcome.NumbersRight}/{outcome.NumbersChecked}"
                  + (outcome.Extra > 0 ? $", {outcome.Extra} extra" : "")
                  + (outcome.DaysRight is { } days ? days ? ", days ok" : ", days off" : "")
                  + (outcome.NotKeptExpected > 0 ? $", not kept {outcome.NotKeptFound}/{outcome.NotKeptExpected}" : "");
        var lines = new List<string> { $"- {outcome.Id}{(outcome.Run > 1 ? $" #{outcome.Run}" : "")}: {status} ({outcome.Milliseconds / 1000.0:0.0} s)" };
        lines.AddRange(outcome.Notes.Select(note => $"    {note}"));
        return string.Join(Environment.NewLine, lines);
    }

    public static string Draft(ImportDraft draft)
    {
        var lines = new List<string> { $"    → \"{draft.Name}\" days [{string.Join(", ", draft.Weekdays)}]" };
        foreach (var workout in draft.Workouts)
        {
            lines.Add($"      {workout.Name}{(workout.Minutes is { } minutes ? $" ({minutes} min)" : "")}");
            lines.AddRange(workout.Exercises.Select(item =>
                $"        {(item.Superset ? "+ " : "")}{item.Written} → {item.ExerciseId ?? "?"} {item.Sets}×{item.RepMin}-{item.RepMax}"
                + $"{(item.Seconds is { } s ? $" {s}s" : "")}{(item.Metres is { } m ? $" {m}m" : "")}{(item.Rest is { } r ? $" rest {r}" : "")}"));
        }

        lines.AddRange((draft.NotKept ?? []).Select(item => $"      not kept {item.Kind}: {item.Words}"));
        return string.Join(Environment.NewLine, lines);
    }

    public static string Summary(IReadOnlyList<CaseOutcome> outcomes)
    {
        var plans = outcomes.Where(item => !item.NotAPlan).ToList();
        var notPlans = outcomes.Where(item => item.NotAPlan).ToList();
        int found = plans.Sum(item => item.Found), required = plans.Sum(item => item.Required);
        int right = plans.Sum(item => item.NumbersRight), numbers = plans.Sum(item => item.NumbersChecked);
        var days = plans.Where(item => item.DaysRight is not null).ToList();
        int notKept = plans.Sum(item => item.NotKeptFound), notKeptWanted = plans.Sum(item => item.NotKeptExpected);
        var lines = new List<string>
        {
            $"Plans right      {plans.Count(item => item.Right)}/{plans.Count}",
            $"Workouts right   {plans.Count(item => item.Workouts == item.WorkoutsExpected)}/{plans.Count}",
            $"Exercises found  {found}/{required} ({Share(found, required)})",
            $"Numbers right    {right}/{numbers} ({Share(right, numbers)})",
            $"Extra exercises  {plans.Sum(item => item.Extra)}, with no library match {plans.Sum(item => item.NoId)}",
            $"Days right       {days.Count(item => item.DaysRight == true)}/{days.Count}",
            $"Not kept found   {notKept}/{notKeptWanted}",
            $"Not a plan       {notPlans.Count(item => item.Right)}/{notPlans.Count} answered with nothing",
            $"Failed           {outcomes.Count(item => item.Failure is not null)}",
            $"Usage            {outcomes.Sum(item => item.Calls)} calls, {outcomes.Sum(item => item.InputTokens):N0} in, {outcomes.Sum(item => item.OutputTokens):N0} out, median {Median(outcomes.Select(item => item.Milliseconds)) / 1000.0:0.0} s a case",
        };
        return string.Join(Environment.NewLine, lines);
    }

    private static string Share(int part, int whole) => whole == 0 ? "-" : ((decimal)part / whole).ToString("P0", CultureInfo.InvariantCulture);

    private static long Median(IEnumerable<long> values)
    {
        var sorted = values.Order().ToList();
        return sorted.Count == 0 ? 0 : sorted[sorted.Count / 2];
    }
}

sealed record EvalArguments(string Cases, int Runs, HashSet<string> Only, string? Out, bool Verbose)
{
    public static EvalArguments Parse(string[] args)
    {
        var cases = Path.Combine(AppContext.GetData("EntryPointFileDirectoryPath") as string ?? "tools/plan-eval", "cases.json");
        var runs = 1;
        var only = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string? output = null;
        var verbose = false;
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--cases": cases = args[++i]; break;
                case "--runs": runs = int.Parse(args[++i], CultureInfo.InvariantCulture); break;
                case "--only": only.UnionWith(args[++i].Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)); break;
                case "--out": output = args[++i]; break;
                case "--verbose" or "-v": verbose = true; break;
                default: throw new ArgumentException($"Unknown argument {args[i]}");
            }
        }

        return new EvalArguments(cases, runs, only, output, verbose);
    }
}

static class Json
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };
}
