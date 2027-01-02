using System.Text.Json.Serialization;

namespace GymBro.Api.Training;

/// <summary>
/// One exercise in a plan workout: how many working sets, the rep range (or seconds, for a hold, or metres, for a
/// run or a carry) and the rest. The load is not set here: the first session asks for a weight that leaves about 3
/// reps (docs/training.md, Rules). <paramref name="Superset"/> joins it to the exercise before, as a workout's
/// superset or circuit; the first of a circuit can carry a clock, <paramref name="Format"/> (a <see cref="BlockFormats"/> value),
/// and an EMOM's or AMRAP's <paramref name="Minutes"/>.
/// </summary>
/// <para>
/// Priorities (<see cref="Growth"/>) change three things, kept apart so Balanced gives the plan back as it was:
/// <paramref name="Lean"/> sets added (or given up, below 0) to <paramref name="Sets"/> in every week,
/// <paramref name="Grow"/> sets added at each of the block's steps, and <paramref name="Added"/> on an exercise a
/// priority brought in. A hand edit changes <paramref name="Sets"/>; the three are worked out again after it.
/// <paramref name="RestCut"/> is the seconds already taken off <paramref name="RestSeconds"/> to make room for one
/// (the rest as made is the two added together).
/// </para>
/// <para>
/// An accessory swapped between blocks (<see cref="AccessorySwaps"/>) keeps <paramref name="Origin"/>, the exercise
/// the plan was made with, so remaking the workout swaps it in again, and <paramref name="SwappedFrom"/>, the one it
/// replaced, while the swap can still be changed or undone. <paramref name="Replaced"/> is that one as it was, to give
/// back then (null on a swap from before it was kept).
/// </para>
/// <para>
/// <paramref name="GoesWith"/> is on one a priority only brought in because of a change (<see cref="Growth.Tied"/>), and
/// it leaves when that change is undone: the lift something is tried for (<see cref="LiftTries"/>), until that lift's
/// next try, or <see cref="AccessorySwaps.Event"/> for a block's swaps, until the next block.
/// </para>
public sealed record PlanExercise(
    string ExerciseId,
    int Sets,
    int? RepMin,
    int? RepMax,
    int? Seconds,
    int RestSeconds,
    int? Metres = null,
    bool Superset = false,
    string? Format = null,
    int? Minutes = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Lean = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Grow = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Added = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int RestCut = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? Origin = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? SwappedFrom = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? GoesWith = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] Replaced? Replaced = null)
{
    /// <summary>The working sets of an ordinary week, before the block's steps: <see cref="Sets"/> and the lean.</summary>
    [JsonIgnore]
    public int Base => Math.Max(1, Sets + Lean);

    /// <summary>The exercise with no swap between blocks on it: another one is in its place by now.</summary>
    public PlanExercise Unswapped() => this with { Origin = null, SwappedFrom = null, Replaced = null };

    /// <summary>The exercise with its swap the plan's own, so it can't be undone any more.</summary>
    public PlanExercise Settled() => this with { SwappedFrom = null, Replaced = null };
}

/// <summary>
/// The exercise a swap between blocks replaced, without what the priorities did to it, and the one it came after when
/// they moved its stand-in (<see cref="PlanEdits.Follows"/>).
/// </summary>
public sealed record Replaced(PlanExercise Exercise, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Follows = null);

/// <summary>
/// A workout in the plan's sequence, like Upper A. Its id is what a session done from it points at.
/// <paramref name="Edited"/> is set once its exercises were changed by hand; remaking the plan drops that.
/// <paramref name="WarmUp"/> and <paramref name="CoolDown"/> are its mobility moves before and stretches after, when
/// the plan has them on (<see cref="Mobility"/>); they're made from its exercises, so an edit makes them again.
/// <paramref name="Log"/> is the workout's own way to log (<see cref="PlanLogs"/>), kept only when it differs from
/// the plan's; null follows the plan. <paramref name="SessionMinutes"/> is the usual time logged when it's just the
/// session, null for <paramref name="Minutes"/>. <paramref name="Weeks"/> is what the session is in each week of a
/// written Cardio plan that follows its weeks (<see cref="RunWeeks"/>), null for one without. <paramref name="Load"/> is
/// what it is next to other plans when set by hand (<see cref="WorkoutLoads"/>), null to go by what it holds.
/// </summary>
public sealed record PlanWorkout(
    Guid Id,
    string Name,
    int Minutes,
    IReadOnlyList<PlanExercise> Exercises,
    bool Edited = false,
    IReadOnlyList<PlanExercise>? WarmUp = null,
    IReadOnlyList<PlanExercise>? CoolDown = null,
    string? Log = null,
    int? SessionMinutes = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RunTarget>? Weeks = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Load = null);

/// <summary>
/// Builds a plan from the setup's answers with fixed rules, no AI (docs/training.md, Rules). The split gives the
/// workouts and each workout's movements in order of priority; each movement takes the first core exercise that
/// fits the kit, the go-easy areas and the experience; movements are added while the workout fits the time.
/// </summary>
public static class PlanGenerator
{
    /// <summary>A workout's movements, most important first. Later ones drop out when time is short.</summary>
    private static readonly IReadOnlyDictionary<string, Slot[]> Templates = new Dictionary<string, Slot[]>
    {
        ["full-a"] = [Slot.Squat, Slot.HorizontalPush, Slot.HorizontalPull, Slot.Hinge, Slot.VerticalPush, Slot.Biceps, Slot.Triceps, Slot.Calves, Slot.Core],
        ["full-b"] = [Slot.Hinge, Slot.VerticalPush, Slot.VerticalPull, Slot.Lunge, Slot.HorizontalPush, Slot.RearDelts, Slot.Triceps, Slot.Biceps, Slot.Core],
        ["upper-a"] = [Slot.HorizontalPush, Slot.HorizontalPull, Slot.VerticalPush, Slot.VerticalPull, Slot.SideDelts, Slot.Biceps, Slot.Triceps, Slot.ChestIsolation, Slot.RearDelts],
        ["upper-b"] = [Slot.VerticalPull, Slot.HorizontalPush, Slot.HorizontalPull, Slot.VerticalPush, Slot.RearDelts, Slot.Triceps, Slot.Biceps, Slot.SideDelts, Slot.ChestIsolation],
        ["lower-a"] = [Slot.Squat, Slot.Hinge, Slot.Lunge, Slot.HamstringIsolation, Slot.QuadIsolation, Slot.Calves, Slot.Core],
        ["lower-b"] = [Slot.Hinge, Slot.Squat, Slot.Glutes, Slot.Lunge, Slot.HamstringIsolation, Slot.Calves, Slot.Core],
        ["push"] = [Slot.HorizontalPush, Slot.VerticalPush, Slot.HorizontalPush, Slot.SideDelts, Slot.Triceps, Slot.ChestIsolation, Slot.Triceps],
        ["pull"] = [Slot.VerticalPull, Slot.HorizontalPull, Slot.HorizontalPull, Slot.RearDelts, Slot.Biceps, Slot.Biceps, Slot.Core],
        ["legs"] = [Slot.Squat, Slot.Hinge, Slot.Lunge, Slot.QuadIsolation, Slot.HamstringIsolation, Slot.Calves, Slot.Core],
    };

    /// <summary>Warming up before the first lift, in seconds. Short workouts keep it brief.</summary>
    private const int WarmUp = 300;
    private const int ShortWarmUp = 120;
    private const int ShortMinutes = 20;

    /// <summary>Moving to the next exercise: setting up, loading, finding the bench.</summary>
    public const int Changeover = 60;

    /// <summary>A working set of reps, in seconds.</summary>
    private const int SetWork = 40;

    /// <summary>The split's workouts in sequence order: a name, a template and which variant of each movement.</summary>
    public static IReadOnlyList<(string Name, string Template, int Variant)> Sequence(string split, int days) => split switch
    {
        Splits.Custom => [.. Enumerable.Range(0, days).Select(index => (CustomName(index), "", index))],
        // Hyrox: strength days between circuits of the race's stations, and run intervals from three days a week.
        Splits.Hyrox when days >= 3 =>
            [("Strength A", "full-a", 0), ("Stations A", HyroxPlan.StationsA, 0), ("Runs A", HyroxPlan.RunsA, 0),
             ("Strength B", "full-b", 1), ("Stations B", HyroxPlan.StationsB, 1), ("Runs B", HyroxPlan.RunsB, 1)],
        Splits.Hyrox => [("Strength A", "full-a", 0), ("Stations A", HyroxPlan.StationsA, 0), ("Strength B", "full-b", 1), ("Stations B", HyroxPlan.StationsB, 1)],
        Splits.UpperLower => [("Upper A", "upper-a", 0), ("Lower A", "lower-a", 0), ("Upper B", "upper-b", 1), ("Lower B", "lower-b", 1)],
        Splits.PushPullLegs when days >= 6 =>
            [("Push A", "push", 0), ("Pull A", "pull", 0), ("Legs A", "legs", 0), ("Push B", "push", 1), ("Pull B", "pull", 1), ("Legs B", "legs", 1)],
        Splits.PushPullLegs => [("Push", "push", 0), ("Pull", "pull", 0), ("Legs", "legs", 0)],
        Splits.PplUpperLower => [("Push", "push", 0), ("Pull", "pull", 0), ("Legs", "legs", 0), ("Upper", "upper-b", 1), ("Lower", "lower-b", 1)],
        _ => [("Full body A", "full-a", 0), ("Full body B", "full-b", 1)],
    };

    /// <summary>
    /// What each workout of a plan of this split trains, by the plan's workout <paramref name="ids"/>. The days a week
    /// give some splits another number of workouts, so the number of ids says which sequence they're from.
    /// </summary>
    private static IReadOnlyList<(Guid Id, string Template, int Variant)> Trains(string split, IReadOnlyList<Guid> ids)
    {
        var sequence = Enumerable.Range(1, 7).Select(days => Sequence(split, days)).FirstOrDefault(item => item.Count == ids.Count) ?? [];
        return [.. sequence.Zip(ids, (item, id) => (id, item.Template, item.Variant))];
    }

    /// <summary>The template of each workout of a plan of this split, by its id: two with the same one train the same. Your own have none.</summary>
    public static IReadOnlyDictionary<Guid, string> TemplatesOf(string split, IReadOnlyList<Guid> ids) =>
        split == Splits.Custom ? new Dictionary<Guid, string>() : Trains(split, ids).ToDictionary(item => item.Id, item => item.Template);

    /// <summary>
    /// A plan of this split's workouts after a change of its days, with each one that went after the one left that trains
    /// the same: Push B's turn was a Push. It's what <see cref="PlanTurns.Kept"/> lists. One with nothing like it left,
    /// such as Hyrox's Runs, isn't in it and keeps the turn it had. Null for your own, whose workouts train what you gave them.
    /// </summary>
    public static IReadOnlyList<Guid>? Listed(string split, IReadOnlyList<PlanWorkout> had, IReadOnlyList<PlanWorkout> has)
    {
        if (split == Splits.Custom)
        {
            return null;
        }

        var left = has.Select(item => item.Id).ToHashSet();
        var was = Trains(split, [.. had.Select(item => item.Id)]);
        return [.. was.Where(item => left.Contains(item.Id)).SelectMany(item =>
            was.Where(gone => !left.Contains(gone.Id) && gone.Template == item.Template).Select(gone => gone.Id).Prepend(item.Id))];
    }

    /// <summary>
    /// The plan's workouts. <paramref name="keepIds"/> are the ids of the workouts a plan of the same split has now: the
    /// ones it still has keep them, so the sequence carries on where it was instead of starting again at A.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Generate(PlanAnswers answers, ExerciseLibrary library, IReadOnlyList<Guid>? keepIds = null, Func<Guid>? newId = null)
    {
        newId ??= Guid.NewGuid;
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        var sequence = Sequence(answers.Split, answers.Weekdays.Count);
        var ids = Trains(answers.Split, keepIds ?? []).ToDictionary(item => (item.Template, item.Variant), item => item.Id);
        var workouts = new List<PlanWorkout>(sequence.Count);
        for (var index = 0; index < sequence.Count; index++)
        {
            var (name, template, variant) = sequence[index];
            var id = ids.TryGetValue((template, variant), out var kept) ? kept : newId();
            if (answers.Split == Splits.Custom)
            {
                workouts.Add(new PlanWorkout(id, name, 0, []));
                continue;
            }

            if (HyroxPlan.IsConditioning(template))
            {
                var (stations, seconds) = HyroxPlan.Fill(template, kit, answers, library, WarmUpFor(answers.Minutes));
                var conditioning = new PlanWorkout(id, name, RoundMinutes(seconds), stations);
                workouts.Add(answers.WarmUp || answers.CoolDown ? Mobility.Attach(conditioning, answers, library) : conditioning);
                continue;
            }

            // A kettlebell plan keeps the finisher's minutes free, then ends the workout with it.
            var finishing = KettlebellFinisher.Applies(kit, answers);
            var reserve = finishing ? KettlebellFinisher.Seconds(variant, answers.Experience) : 0;
            var (exercises, _) = Fill(Templates[template], variant, kit, answers, library, reserve);
            if (finishing)
            {
                exercises.AddRange(KettlebellFinisher.For(variant, exercises, answers, library));
            }

            workouts.Add(Mobility.Attach(new PlanWorkout(id, name, Minutes(exercises, answers.Minutes), exercises), answers, library));
        }

        // Priorities change the sets and order last; their warm-ups follow the exercises, so they're made again.
        return Grown(workouts, answers, library, before: null);
    }

    private static (List<PlanExercise> Exercises, int Seconds) Fill(Slot[] slots, int variant, IReadOnlySet<string> kit, PlanAnswers answers, ExerciseLibrary library, int reserve = 0)
    {
        var budget = answers.Minutes * 60 - reserve;
        var total = WarmUpFor(answers.Minutes);
        var picked = new List<PlanExercise>();
        var seen = new Dictionary<Slot, int>();
        foreach (var slot in slots)
        {
            // A movement that comes twice in a workout (two presses on Push) takes the next exercise the second time.
            var repeat = seen.GetValueOrDefault(slot);
            seen[slot] = repeat + 1;
            var fitting = CoreExercises.Fitting(slot, kit, answers.GoEasy, answers.Experience, answers.Goal)
                .Where(item => library.Find(item.Id) is not null && picked.All(done => done.ExerciseId != item.Id))
                .ToList();
            if (fitting.Count == 0)
            {
                continue;
            }

            // A strength plan opens every workout with its main barbell lift, so the B workouts don't swap it out.
            var first = picked.Count == 0;
            var shift = first && answers.Goal == PlanGoals.Strength ? 0 : variant;
            var core = fitting[(shift + repeat) % fitting.Count];
            var prescription = Prescribe(library.Find(core.Id)!, Compound(slot), first, answers);
            var seconds = Duration(prescription);
            // Always at least two exercises, however short the time. One that doesn't fit leaves room for a shorter one.
            if (picked.Count >= 2 && total + seconds > budget)
            {
                continue;
            }

            picked.Add(prescription);
            total += seconds;
        }

        return (picked, total);
    }

    /// <summary>
    /// The big movements, which take the compound rep range and rest. Isolation and core slots don't, whatever the
    /// source calls the exercise (it calls face pulls and dead bugs compound).
    /// </summary>
    public static bool Compound(Slot slot) => slot is Slot.Squat or Slot.Hinge or Slot.Lunge or Slot.HorizontalPush
        or Slot.VerticalPush or Slot.HorizontalPull or Slot.VerticalPull or Slot.Glutes;

    /// <summary>Sets, reps and rest for one exercise (docs/training.md, Rules: rep ranges, rest defaults).</summary>
    public static PlanExercise Prescribe(Exercise exercise, bool compound, bool first, PlanAnswers answers)
    {
        var experienced = answers.Experience == Experience.Experienced;
        var isNew = answers.Experience == Experience.New;
        var sets = compound ? (experienced ? 4 : 3) : (isNew ? 2 : 3);
        if (answers.Minutes <= ShortMinutes)
        {
            sets = Math.Min(sets, 2);
        }

        var rest = Rest(exercise, compound, answers.Goal, first);
        if (exercise.Measure == ExerciseMeasure.Time)
        {
            var hold = isNew ? 30 : experienced ? 60 : 45;
            return new PlanExercise(exercise.Id, sets, null, null, hold, rest);
        }

        var (low, high) = exercise.Measure == ExerciseMeasure.Reps
            ? compound ? (8, 15) : (10, 20)
            : answers.Goal switch
            {
                PlanGoals.Strength when compound && first => (3, 6),
                PlanGoals.Strength when compound => (6, 8),
                PlanGoals.Strength => (8, 12),
                PlanGoals.Fitness when compound => (8, 12),
                PlanGoals.Fitness => (12, 15),
                _ when compound => (6, 10),
                _ => (10, 15),
            };
        if (answers.Goal == PlanGoals.Strength && compound && first && exercise.Measure == ExerciseMeasure.WeightReps)
        {
            sets = Math.Max(sets, answers.Minutes <= ShortMinutes ? 2 : 4);
        }

        return new PlanExercise(exercise.Id, sets, low, high, null, rest);
    }

    /// <summary>
    /// Rest between sets, by group (docs/training.md, Rules: rest defaults; the same table as the workout screen's
    /// timer, frontend lib/workout `REST`): heavy barbell compounds 3:00, other compounds 2:30, isolation 1:45, core
    /// 1:30, a minute between holds. A strength plan's first, heaviest lift gets a minute more; fitness takes a third off.
    /// </summary>
    public static int Rest(Exercise exercise, bool compound, string goal, bool first = false)
    {
        if (exercise.Measure == ExerciseMeasure.Time)
        {
            return RestHold;
        }

        var rest = RestOf(exercise, compound);
        return goal switch
        {
            PlanGoals.Strength when compound && first => rest + RestStrengthFirst,
            PlanGoals.Fitness => (int)(Math.Round(rest * 2 / 3.0 / 15) * 15),
            _ => rest,
        };
    }

    public const int RestHeavy = 180;
    public const int RestCompound = 150;
    public const int RestIsolation = 105;
    public const int RestCore = 90;
    public const int RestHold = 60;
    public const int RestStrengthFirst = 60;

    /// <summary>The group's rest: core first (whatever the source calls it), then a barbell compound, any compound, isolation.</summary>
    public static int RestOf(Exercise exercise, bool compound) =>
        exercise.PrimaryMuscles.Contains("abdominals") ? RestCore
        : compound && exercise.Equipment == "barbell" ? RestHeavy
        : compound ? RestCompound
        : RestIsolation;

    /// <summary>An exercise's time in the workout: each set's work and rest, and the changeover to it.</summary>
    public static int Duration(PlanExercise exercise) => Duration(exercise, exercise.Base);

    /// <summary><see cref="Duration(PlanExercise)"/> at <paramref name="sets"/> sets, as at a step's peak.</summary>
    public static int Duration(PlanExercise exercise, int sets) => sets * (Work(exercise) + exercise.RestSeconds) + Changeover;

    /// <summary>
    /// One set's work, in seconds: a hold's time; a distance at about 5:00 a km (a run, a row) or, under 300 m, a slow
    /// 45 s and a half second a metre (a sled, a carry); else 40 s of reps.
    /// </summary>
    public static int Work(PlanExercise exercise) => exercise.Seconds
        ?? (exercise.Metres is { } metres ? (metres >= 300 ? metres * 3 / 10 : 45 + metres / 2) : SetWork);

    public static int WarmUpFor(int minutes) => minutes <= ShortMinutes ? ShortWarmUp : WarmUp;

    /// <summary>
    /// The workouts as the answers' priorities make them (<see cref="Growth"/>), with warm-ups and cool-downs made
    /// again for any workout whose exercises changed. <paramref name="before"/> is the plan an edit was made to, null
    /// when the answers changed.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Grown(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library, IReadOnlyList<PlanWorkout>? before)
    {
        var grown = Growth.Apply(workouts, answers, library, before);
        return [.. grown.Select((workout, index) => ReferenceEquals(workout, workouts[index]) || !(answers.WarmUp || answers.CoolDown)
            ? workout
            : Mobility.Attach(workout, answers, library))];
    }

    /// <summary>"Workout A" to "Workout G": your own plan's workouts until you name them.</summary>
    public static string CustomName(int index) => $"Workout {(char)('A' + index)}";

    /// <summary>
    /// Your own plan after a change of answers: its workouts stay as you made them. More days add empty ones at the
    /// end; fewer drop the last ones.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> KeepCustom(IReadOnlyList<PlanWorkout> current, int days, Func<Guid>? newId = null)
    {
        newId ??= Guid.NewGuid;
        var kept = current.Take(days).ToList();
        var names = kept.Select(item => item.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (var index = kept.Count; kept.Count < days; index++)
        {
            var name = CustomName(index);
            if (names.Add(name))
            {
                kept.Add(new PlanWorkout(newId(), name, 0, []));
            }
        }

        return kept;
    }

    /// <summary>A workout's estimate: the warm-up and each exercise's time, to the nearest 5 minutes.</summary>
    public static int Minutes(IReadOnlyList<PlanExercise> exercises, int planMinutes) =>
        RoundMinutes(WarmUpFor(planMinutes) + Seconds(exercises));


    /// <summary>
    /// The exercises' time: each one's <see cref="Duration"/>, except that an EMOM or AMRAP block runs for its
    /// minutes (and a changeover), whatever its sets.
    /// </summary>
    public static int Seconds(IReadOnlyList<PlanExercise> exercises)
    {
        var total = 0;
        for (var index = 0; index < exercises.Count; index++)
        {
            var item = exercises[index];
            if (item.Format is BlockFormats.Emom or BlockFormats.Amrap && item.Minutes is { } minutes)
            {
                total += minutes * 60 + Changeover;
                while (index + 1 < exercises.Count && exercises[index + 1].Superset)
                {
                    index++;
                }

                continue;
            }

            total += Duration(item);
        }

        return total;
    }

    /// <summary>To the nearest 5 minutes, as "~55 min" shows it.</summary>
    private static int RoundMinutes(int seconds) => Math.Max(5, (int)Math.Round(seconds / 300.0) * 5);
}

/// <summary>A plan's workouts as stored in its JSON column.</summary>
public static class PlanWorkouts
{
    private static readonly System.Text.Json.JsonSerializerOptions Options = new(System.Text.Json.JsonSerializerDefaults.Web);

    public static string Serialize(IReadOnlyList<PlanWorkout> workouts) => System.Text.Json.JsonSerializer.Serialize(workouts, Options);

    public static IReadOnlyList<PlanWorkout> Parse(string? json) =>
        string.IsNullOrWhiteSpace(json) ? [] : System.Text.Json.JsonSerializer.Deserialize<List<PlanWorkout>>(json, Options) ?? [];

    /// <summary>
    /// The kind each workout is saved as once done (<see cref="WorkoutKinds.Of"/>, from its own exercises), so a planned
    /// day can show the same icon its workout will. Not stored: it follows the exercises.
    /// </summary>
    public static IReadOnlyDictionary<Guid, string> Kinds(IReadOnlyList<PlanWorkout> workouts, ExerciseLibrary library) =>
        workouts.ToDictionary(item => item.Id, item => WorkoutKinds.Of(item.Exercises.Select(exercise => exercise.ExerciseId), library));
}
