namespace GymBro.Api.Training;

/// <summary>A swap life made in a workout: <paramref name="From"/> the plan's exercise, <paramref name="To"/> what takes its place, or null when it's left out.</summary>
public sealed record LifeSwap(string From, string? To);

/// <summary>
/// A plan workout as life remakes it for a while (<see cref="LifeWorkouts"/>): its exercises and estimate, and the
/// swaps made. <paramref name="Bike"/>: a Cardio workout logged as a session, a run, goes on the bike.
/// </summary>
public sealed record LifeWorkout(Guid Id, int Minutes, IReadOnlyList<PlanExercise> Exercises, IReadOnlyList<LifeSwap> Swaps, bool Bike = false);

/// <summary>
/// Days with the same life for a plan: Away with what's there (<paramref name="Equipment"/>, the plan presets, and
/// <paramref name="Minutes"/>, which the app fits each workout to as Busy does) and joints to go easy on
/// (<paramref name="Joints"/>, Sore or hurt). <paramref name="Workouts"/> are only the ones that change.
/// </summary>
public sealed record LifeSpan(DateOnly From, DateOnly To, IReadOnlyList<string> Equipment, int? Minutes, IReadOnlyList<string> Joints, IReadOnlyList<LifeWorkout> Workouts);

/// <summary>After Sore or hurt: the exercises it swapped come back lighter, from <paramref name="From"/> to <paramref name="To"/>.</summary>
public sealed record LifeEase(DateOnly From, DateOnly To, IReadOnlyList<string> Exercises);

/// <summary>
/// Away with what's there and Sore or hurt remake a plan's workouts for a while (docs/training.md → Life events). The
/// plan itself stays as it is: the app shows and starts the remade workout on the days it covers.
/// <list type="bullet">
/// <item>What the kit can't do takes the first swap for the same movement, else for the same main muscle
/// (<see cref="Swaps.For"/>), else it's left out. Cardio and stretching need nothing.</item>
/// <item>What loads a sore joint takes the first exercise for the same movement that doesn't, as Go easy on does; a
/// squat or lunge with none takes a stand-in (a glute or hinge lift, <see cref="LifeSettings.StandIns"/>); else
/// it's left out. Runs go on the bike for knees, hips and ankles.</item>
/// </list>
/// A swapped exercise keeps the sets (and the priorities' steps) of the one it replaces, with its own reps and rest.
/// </summary>
public static class LifeWorkouts
{
    private static readonly HashSet<string> NotLifting = new(StringComparer.Ordinal) { "cardio", "stretching" };

    /// <summary>
    /// <paramref name="workout"/> as life makes it with <paramref name="kit"/> (the generator's kit, or null to keep
    /// the plan's) and <paramref name="joints"/> to go easy on, or null when nothing changes.
    /// </summary>
    public static LifeWorkout? Remake(
        PlanWorkout workout,
        string planKind,
        PlanAnswers answers,
        IReadOnlySet<string>? kit,
        IReadOnlyCollection<string> joints,
        ExerciseLibrary library,
        LifeSettings settings)
    {
        if (planKind == PlanKinds.Mobility)
        {
            return null;
        }

        var bike = joints.Any(settings.BikeFor.Contains);
        if (planKind == PlanKinds.Cardio && workout.Exercises.Count == 0)
        {
            // Logged as a session, it's only a name and a time: a run by its name goes on the bike.
            return bike && IsRunName(workout.Name, settings) ? new LifeWorkout(workout.Id, workout.Minutes, [], [], Bike: true) : null;
        }

        var planKit = EquipmentPresets.KitOf(answers.Equipment);
        var using_ = kit ?? planKit;
        var goEasy = answers.GoEasy.Concat(joints).Distinct(StringComparer.Ordinal).ToList();
        var taken = workout.Exercises.Select(item => item.ExerciseId).ToHashSet(StringComparer.Ordinal);
        var made = new PlanExercise?[workout.Exercises.Count];
        var swaps = new List<LifeSwap>();
        for (var index = 0; index < workout.Exercises.Count; index++)
        {
            var item = workout.Exercises[index];
            made[index] = item;
            var exercise = library.Find(item.ExerciseId);
            if (exercise is null)
            {
                continue;
            }

            if (settings.Runs.Contains(item.ExerciseId))
            {
                if (bike && library.Find(settings.Bike) is { } cycle && taken.Add(cycle.Id))
                {
                    // The same minutes on the bike: a run's distance becomes its time.
                    made[index] = item with { ExerciseId = cycle.Id, Seconds = item.Seconds ?? (item.Metres is null ? null : PlanGenerator.Work(item)), Metres = null, Origin = null, SwappedFrom = null };
                    swaps.Add(new LifeSwap(item.ExerciseId, cycle.Id));
                }

                continue;
            }

            // A Hyrox station needs its kit even when it's cardio (a SkiErg, a rower).
            var station = HyroxPlan.IsStation(item.ExerciseId);
            var sore = Loads(item.ExerciseId).Any(joints.Contains);
            var lacking = kit is not null && (station || !NotLifting.Contains(exercise.Category)) && !Fits(exercise, kit, settings);
            if (!sore && !lacking)
            {
                continue;
            }

            if (station)
            {
                // A station is done another way as the plan setup does it, with its own distance, reps or time.
                var standIn = HyroxPlan.StandIn(item, using_, goEasy, library, taken);
                swaps.Add(new LifeSwap(item.ExerciseId, standIn?.ExerciseId));
                made[index] = standIn;
                if (standIn is not null)
                {
                    taken.Add(standIn.ExerciseId);
                }

                continue;
            }

            // What the workout has around it: the ones made so far and the ones still to come.
            var around = made.Take(index).OfType<PlanExercise>().Select(kept => kept.ExerciseId)
                .Concat(workout.Exercises.Skip(index + 1).Select(next => next.ExerciseId)).ToList();
            var to = Swap(exercise, sore, using_, goEasy, answers, library, settings, taken, around);
            swaps.Add(new LifeSwap(item.ExerciseId, to?.Id));
            if (to is null)
            {
                made[index] = null;
                continue;
            }

            taken.Add(to.Id);
            made[index] = Prescribed(item, exercise, to, !made.Take(index).Any(kept => kept is not null), answers);
        }

        if (swaps.Count == 0)
        {
            return null;
        }

        var exercises = Joined(workout.Exercises, made);
        return new LifeWorkout(workout.Id, PlanGenerator.Minutes(exercises, answers.Minutes), exercises, swaps);
    }

    /// <summary>
    /// The plan's spans from <paramref name="today"/> on: days with the same Away with what's there and the same sore
    /// joints, each with the workouts that change. Sore or hurt answered Go easy for good keeps its joints until the
    /// plan goes easy on them itself (Update plan).
    /// </summary>
    public static IReadOnlyList<LifeSpan> Spans(
        string planKind,
        PlanAnswers answers,
        IReadOnlyList<PlanWorkout> workouts,
        IEnumerable<LifeEntry> events,
        DateOnly today,
        ExerciseLibrary library,
        LifeSettings settings)
    {
        if (planKind == PlanKinds.Mobility)
        {
            return [];
        }

        var open = today.AddDays(settings.AheadDays);
        var relevant = new List<(DateOnly From, DateOnly To, LifeEntry Entry)>();
        foreach (var entry in events)
        {
            // A Cardio plan stays as planned away: runs need nothing.
            if (entry.Kind == LifeKinds.Away && entry.Mode == LifeModes.Kit && entry.To >= today && planKind != PlanKinds.Cardio)
            {
                relevant.Add((Max(entry.From, today), entry.To, entry));
            }
            else if (entry.Kind == LifeKinds.Sore && entry.Answer == LifeAnswers.Keep && entry.Joints.Any(joint => !answers.GoEasy.Contains(joint)))
            {
                relevant.Add((Max(entry.From, today), open, entry));
            }
            else if (entry.Kind == LifeKinds.Sore && entry.Answer != LifeAnswers.Keep && entry.To >= today)
            {
                relevant.Add((Max(entry.From, today), entry.To, entry));
            }
        }

        if (relevant.Count == 0)
        {
            return [];
        }

        var bounds = relevant.SelectMany(item => new[] { item.From, item.To.AddDays(1) }).Distinct().Order().ToList();
        var spans = new List<LifeSpan>();
        for (var at = 0; at < bounds.Count - 1; at++)
        {
            var from = bounds[at];
            var to = bounds[at + 1].AddDays(-1);
            var covering = relevant.Where(item => item.From <= from && to <= item.To).Select(item => item.Entry).ToList();
            var away = covering.FirstOrDefault(entry => entry.Kind == LifeKinds.Away);
            var joints = covering.Where(entry => entry.Kind == LifeKinds.Sore).SelectMany(entry => entry.Joints)
                .Where(joint => !answers.GoEasy.Contains(joint)).Distinct(StringComparer.Ordinal)
                .OrderBy(joint => Joints.All.ToList().IndexOf(joint)).ToList();
            if (away is null && joints.Count == 0)
            {
                continue;
            }

            var equipment = away?.Equipment ?? [];
            var kit = away is null ? null : EquipmentPresets.KitOf(equipment);
            var remade = workouts.Select(workout => Remake(workout, planKind, answers, kit, joints, library, settings)).OfType<LifeWorkout>().ToList();
            var minutes = away?.Minutes;
            if (remade.Count == 0 && minutes is null)
            {
                continue;
            }

            var span = new LifeSpan(from, to, equipment, minutes, joints, remade);
            if (spans.Count > 0 && Same(spans[^1], span) && spans[^1].To.AddDays(1) == from)
            {
                spans[^1] = spans[^1] with { To = to };
            }
            else
            {
                spans.Add(span);
            }
        }

        return spans;
    }

    /// <summary>
    /// After Sore or hurt ends (not Go easy for good), the exercises it swapped in each workout come back lighter for
    /// <see cref="LifeSettings.EaseDays"/>: the eases still running on <paramref name="today"/>.
    /// </summary>
    public static IReadOnlyList<LifeEase> Eases(
        string planKind,
        PlanAnswers answers,
        IReadOnlyList<PlanWorkout> workouts,
        IEnumerable<LifeEntry> events,
        DateOnly today,
        ExerciseLibrary library,
        LifeSettings settings)
    {
        var eases = new List<LifeEase>();
        foreach (var entry in events.Where(entry => entry.Kind == LifeKinds.Sore && entry.Answer != LifeAnswers.Keep && entry.To < today))
        {
            var from = entry.To.AddDays(1);
            var to = entry.To.AddDays(settings.EaseDays);
            if (today > to)
            {
                continue;
            }

            var joints = entry.Joints.Where(joint => !answers.GoEasy.Contains(joint)).ToList();
            var swapped = workouts
                .Select(workout => Remake(workout, planKind, answers, null, joints, library, settings))
                .OfType<LifeWorkout>()
                .SelectMany(workout => workout.Swaps.Select(swap => swap.From))
                .Distinct(StringComparer.Ordinal)
                .ToList();
            if (swapped.Count > 0)
            {
                eases.Add(new LifeEase(from, to, swapped));
            }
        }

        return eases;
    }

    /// <summary>A Cardio session named as a run: "Easy run", "Long runs", "Jog"; not one already on the bike ("Easy run on the bike").</summary>
    public static bool IsRunName(string name, LifeSettings settings)
    {
        var words = name.Split([' ', '-', '/', ',', '·'], StringSplitOptions.RemoveEmptyEntries).Select(word => word.ToLowerInvariant()).ToList();
        return words.Any(settings.RunWords.Contains) && !words.Contains("bike");
    }

    /// <summary>The areas an exercise loads hardest, from the core list and the Hyrox stations; none for the rest of the library.</summary>
    public static IReadOnlyList<string> Loads(string exerciseId) =>
        CoreExercises.All.Where(item => item.Id == exerciseId).SelectMany(item => item.Loads)
            .Concat(HyroxPlan.LoadsOf(exerciseId)).Distinct(StringComparer.Ordinal).ToList();

    /// <summary>
    /// The kit is there for it: a core exercise's own kit, else a Hyrox station's (a sled, a SkiErg), else the
    /// library's equipment as the generator's kit. Kit the plan setup doesn't ask about (a band, a ball) is taken as there.
    /// </summary>
    public static bool Fits(Exercise exercise, IReadOnlySet<string> kit, LifeSettings settings)
    {
        var core = CoreExercises.All.Where(item => item.Id == exercise.Id).ToList();
        if (core.Count > 0)
        {
            return core.Any(item => item.Kit.Any(kit.Contains));
        }

        if (HyroxPlan.KitOf(exercise.Id) is { Count: > 0 } stationKit)
        {
            return stationKit.Any(kit.Contains);
        }

        // The library calls a pull-up "body only": with no bar there, one named for a bar isn't.
        if (!kit.Contains(Kit.Bar) && settings.BarWords.Any(word => exercise.Name.Contains(word, StringComparison.OrdinalIgnoreCase)))
        {
            return false;
        }

        return Swaps.KitOf(exercise.Equipment) is not { } need || kit.Contains(need);
    }

    private static Exercise? Swap(
        Exercise exercise,
        bool sore,
        IReadOnlySet<string> kit,
        IReadOnlyCollection<string> goEasy,
        PlanAnswers answers,
        ExerciseLibrary library,
        LifeSettings settings,
        IReadOnlySet<string> taken,
        IReadOnlyList<string> around)
    {
        // A sore joint takes only what the core list knows doesn't load it; the kit takes the same muscle too, of the
        // same kind (a strength exercise for a strength one, not a jump), with the kit there for it (a pull-up's bar).
        var options = Swaps.For(exercise, library, kit, goEasy)
            .Where(option => !sore || option.Why == Swaps.SameMovement)
            .Select(option => (Option: library.Find(option.Id), option.Why))
            .Where(pair => pair.Option is not null)
            .Select(pair => (Option: pair.Option!, pair.Why))
            .Where(pair => !taken.Contains(pair.Option.Id) && pair.Option.Level != "expert" && Fits(pair.Option, kit, settings)
                && (pair.Why == Swaps.SameMovement || pair.Option.Category == exercise.Category)
                && !(answers.Experience == Experience.New && CoreExercises.All.Any(item => item.Id == pair.Option.Id && item.Hard)))
            .Select(pair => pair.Option);
        if (options.FirstOrDefault() is { } found)
        {
            return found;
        }

        if (!sore)
        {
            return null;
        }

        // A stand-in comes for a movement the workout doesn't have yet, so it isn't three bridges in a row.
        var has = around.SelectMany(SlotsOf).ToHashSet();
        foreach (var slot in SlotsOf(exercise.Id))
        {
            var key = slot.ToString().ToLowerInvariant();
            foreach (var name in settings.StandIns.GetValueOrDefault(key, []))
            {
                if (!Enum.TryParse<Slot>(name, ignoreCase: true, out var standIn) || has.Contains(standIn))
                {
                    continue;
                }

                var fit = CoreExercises.Fitting(standIn, kit, goEasy, answers.Experience, answers.Goal)
                    .Select(item => library.Find(item.Id))
                    .OfType<Exercise>()
                    .FirstOrDefault(item => !taken.Contains(item.Id));
                if (fit is not null)
                {
                    return fit;
                }
            }
        }

        return null;
    }

    private static IEnumerable<Slot> SlotsOf(string exerciseId) =>
        CoreExercises.All.Where(item => item.Id == exerciseId).Select(item => item.Slot).Distinct();

    /// <summary>The one it replaces's sets, steps and place in a superset, with the new one's own reps and rest.</summary>
    private static PlanExercise Prescribed(PlanExercise was, Exercise from, Exercise to, bool first, PlanAnswers answers)
    {
        if (was.Metres is not null)
        {
            return was with { ExerciseId = to.Id, Origin = null, SwappedFrom = null };
        }

        var slots = SlotsOf(from.Id).ToList();
        var compound = slots.Count > 0 ? slots.Any(PlanGenerator.Compound) : from.Mechanic == "compound";
        var made = PlanGenerator.Prescribe(to, compound, first, answers);
        return was with
        {
            ExerciseId = to.Id,
            RepMin = made.RepMin,
            RepMax = made.RepMax,
            Seconds = made.Seconds,
            // No rest before a superset's next one stays none.
            RestSeconds = was.RestSeconds == 0 ? 0 : Math.Max(made.RestSeconds - was.RestCut, Math.Min(made.RestSeconds, TrainingNumbers.Current.Priorities.RestFloor)),
            Origin = null,
            SwappedFrom = null,
        };
    }

    /// <summary>
    /// The kept exercises in order. When a circuit's first is left out, the next one in it leads: it takes the clock
    /// (the format and minutes) and starts the circuit.
    /// </summary>
    private static List<PlanExercise> Joined(IReadOnlyList<PlanExercise> all, PlanExercise?[] made)
    {
        var joined = new List<PlanExercise>(all.Count);
        PlanExercise? lead = null;
        for (var index = 0; index < all.Count; index++)
        {
            if (made[index] is not { } item)
            {
                // A circuit's first (or one leading it now) hands the lead on.
                if (!all[index].Superset || lead is not null)
                {
                    lead = lead ?? all[index];
                }

                continue;
            }

            if (lead is not null && item.Superset)
            {
                item = item with { Superset = false, Format = item.Format ?? lead.Format, Minutes = item.Minutes ?? lead.Minutes };
            }

            lead = null;
            joined.Add(item);
        }

        return joined;
    }

    private static bool Same(LifeSpan a, LifeSpan b) =>
        a.Minutes == b.Minutes && a.Equipment.SequenceEqual(b.Equipment) && a.Joints.SequenceEqual(b.Joints);

    private static DateOnly Max(DateOnly a, DateOnly b) => a > b ? a : b;
}
