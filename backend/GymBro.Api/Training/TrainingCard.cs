using System.Text.Json.Serialization;

namespace GymBro.Api.Training;

/// <summary>A set as the Training numbers card reads it: its exercise and the set. Pass them oldest first.</summary>
public sealed record CardSet(string ExerciseId, RecordSet Set);

/// <summary>A day's trend weight and its band (one standard deviation), from Progress's trend.</summary>
public sealed record BodyWeight(decimal Kg, decimal BandKg);

/// <summary>
/// A lift on a day: the best set's estimated max (<see cref="Value"/>), how far off it likely is either way
/// (<see cref="Likely"/>, kg; the possible range is twice that), and the set. For a body-weight move the load is the
/// share of that day's trend weight (<see cref="BodyKg"/>) plus any weight added. <see cref="Light"/>: the day was light
/// on purpose (<see cref="LightWeeks"/>), so Home's Strength line leaves it out. <see cref="PlanRir"/>: the reps in
/// reserve the plan asked for that day, left out for a workout done without one.
/// </summary>
public sealed record LiftPoint(
    DateOnly Date, decimal Value, decimal Likely, decimal Kg, int Reps, int? Rir, decimal? BodyKg,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Light = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PlanRir = null);

/// <summary>An exercise's est. max on each day it was done, oldest first.</summary>
public sealed record CardLift(string ExerciseId, bool BodyWeight, IReadOnlyList<LiftPoint> Points);

/// <summary>
/// The big three's total over the trend weight on a day one of them was done: × body weight (<see cref="Ratio"/>) and
/// DOTS (null without a sex it's set for). <see cref="Likely"/> is the likely range as a share, from the lifts' and the
/// weight's.
/// </summary>
public sealed record RelativePoint(DateOnly Date, decimal TotalKg, decimal WeightKg, decimal Ratio, decimal? Dots, decimal Likely);

/// <summary>
/// Estimated VO2 max on a run day: the best run of the look-back (<see cref="RunDate"/>, its distance and time), the
/// likely range (ml/kg/min either way; possible is twice), and the 5k time that fitness runs.
/// </summary>
public sealed record Vo2Point(DateOnly Date, decimal Value, decimal Likely, DateOnly RunDate, decimal Metres, int Seconds, int FiveKSeconds);

/// <summary>
/// A week of the card: <see cref="TrainingWeek"/>'s, the cardio time in it, the records its workouts set, the average
/// RIR of its working sets that logged one (null with none), its hard sets per muscle (<see cref="CardMuscle"/>), and
/// its totals up to today's weekday (<see cref="WeekSoFar"/>), so a week still going can be held against your usual
/// to the same day, and each plan's own week (<see cref="PlanWeeks"/>), none in a week no plan ran.
/// </summary>
public sealed record CardWeek(
    DateOnly Start, int Workouts, int? Planned, int Needed, bool Met, decimal Sets, decimal VolumeKg, int Seconds, int CardioSeconds, int Records,
    decimal? Rir, IReadOnlyDictionary<string, CardMuscle> Muscles, WeekSoFar? SoFar = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PlanWeekLine>? Plans = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WeekProtein? Protein = null);

/// <summary>A week's totals from its first day to the weekday today is (on a Wednesday: Monday to Wednesday).</summary>
public sealed record WeekSoFar(int Workouts, decimal Sets, decimal VolumeKg, int Seconds, int CardioSeconds)
{
    public static readonly WeekSoFar None = new(0, 0, 0, 0, 0);
}

/// <summary>
/// A muscle's week: its sets as <see cref="MuscleVolume.Count"/> counts them (a main muscle's in full, a helping one's
/// as half, each set for what it's worth) and the days it was worked as a main muscle.
/// </summary>
public sealed record CardMuscle(decimal Sets, int Days);

/// <summary>A week's effort: the average RIR of its working sets that logged one, and its sets per muscle.</summary>
public sealed record WeekEffort(decimal? Rir, IReadOnlyDictionary<string, CardMuscle> Muscles);

/// <summary>
/// The muscles a lift works: its main ones, and the ones it helps (none of them main). An isolation lift
/// (<see cref="Isolation"/>) weighs less in Home's Strength line for all muscles.
/// </summary>
public sealed record LiftMuscles(IReadOnlyList<string> Main, IReadOnlyList<string> Helping, bool Isolation);

/// <summary>A run of days on one diet phase (<see cref="DietPhases"/>), <see cref="From"/> to <see cref="To"/> inclusive.</summary>
public sealed record DietPhase(string Kind, DateOnly From, DateOnly To);

/// <summary>The kinds of <see cref="DietPhase"/>.</summary>
public static class DietPhases
{
    public const string Cut = "cut";
    public const string Maintain = "maintain";
    public const string Bulk = "bulk";
}

/// <summary>
/// Home's Training numbers card (docs/training.md → Training numbers card). Everything is worked out from the sets
/// and weigh-ins on each request; nothing estimated is stored, so a change to <c>shared/training-numbers.json</c>
/// changes every chart. The pages that compare with the start of the dates in view (the Strength Index, Your lifts)
/// are worked out by the app from <see cref="Lifts"/>.
/// </summary>
public static class TrainingCard
{
    /// <summary>
    /// Each exercise's best estimated max per day. A lift's comes from its weight; a body-weight move with a share in
    /// <see cref="TrainingNumbers.BodyWeightShares"/> counts that share of the day's trend weight as load, and is left
    /// out on a day without one. Most often done first.
    /// </summary>
    public static IReadOnlyList<CardLift> Lifts(IEnumerable<CardSet> sets, Func<string, string> measureOf, Func<DateOnly, BodyWeight?> weightOn, TrainingNumbers numbers)
    {
        var lifts = new List<CardLift>();
        foreach (var exercise in sets.Where(row => row.Set.Scores).GroupBy(row => row.ExerciseId))
        {
            var measure = measureOf(exercise.Key);
            var share = numbers.BodyWeightShares.GetValueOrDefault(exercise.Key);
            var bodyWeight = measure == ExerciseMeasure.Reps && share > 0;
            if (measure != ExerciseMeasure.WeightReps && !bodyWeight)
            {
                continue;
            }

            var byDay = new SortedDictionary<DateOnly, LiftPoint>();
            foreach (var (_, set) in exercise)
            {
                decimal? body = null;
                var load = set.Kg;
                if (bodyWeight)
                {
                    if (weightOn(set.Date) is not { } weight)
                    {
                        continue;
                    }

                    body = weight.Kg;
                    load = Math.Round(weight.Kg * share + (set.Kg ?? 0), 2, MidpointRounding.AwayFromZero);
                }

                if (EstimatedMax.With(set.Type, load, set.Reps, set.Rir, numbers) is not { } estimate)
                {
                    continue;
                }

                if (byDay.TryGetValue(set.Date, out var held) && held.Value >= estimate.Value)
                {
                    continue;
                }

                var likely = Math.Round((estimate.High - estimate.Value) * numbers.Card.LikelyShare, 2, MidpointRounding.AwayFromZero);
                byDay[set.Date] = new LiftPoint(set.Date, estimate.Value, likely, load!.Value, set.Reps!.Value, set.Rir, body);
            }

            if (byDay.Count > 0)
            {
                lifts.Add(new CardLift(exercise.Key, bodyWeight, byDay.Values.ToList()));
            }
        }

        return lifts
            .OrderByDescending(lift => lift.Points.Count)
            .ThenByDescending(lift => lift.Points[^1].Date)
            .ThenBy(lift => lift.ExerciseId, StringComparer.Ordinal)
            .ToList();
    }

    /// <summary>
    /// The big three and the lifts the card draws. A saved pick wins; with none, the big three are the settings' and Your
    /// lifts are the most-done lifts outside them, up to <see cref="CardSettings.Lines"/>.
    /// </summary>
    public static (IReadOnlyList<string> BigThree, IReadOnlyList<string> Lifts) Picks(
        IReadOnlyList<string>? savedBigThree, IReadOnlyList<string>? savedLifts, IReadOnlyList<CardLift> lifts, TrainingNumbers numbers)
    {
        var bigThree = savedBigThree is { Count: > 0 } ? savedBigThree : numbers.Card.BigThree;
        var picked = savedLifts?.Where(id => !bigThree.Contains(id)).ToList() ?? lifts
            .Where(lift => !bigThree.Contains(lift.ExerciseId))
            .Take(numbers.Card.Lines)
            .Select(lift => lift.ExerciseId)
            .ToList();
        return (bigThree, picked);
    }

    /// <summary>
    /// On each day one of the big three was done, from the third's first: their latest est. max added up (each no older
    /// than <see cref="CardSettings.StaleAfterDays"/>) over that day's trend weight. Days without all three or a
    /// weight are left out.
    /// </summary>
    public static IReadOnlyList<RelativePoint> Relative(IReadOnlyList<CardLift> bigThree, Func<DateOnly, BodyWeight?> weightOn, string? sex, TrainingNumbers numbers)
    {
        if (bigThree.Count == 0)
        {
            return [];
        }

        var dots = sex is not null ? numbers.Card.Dots.GetValueOrDefault(sex) : null;
        var days = bigThree.SelectMany(lift => lift.Points.Select(point => point.Date)).Distinct().Order();
        var points = new List<RelativePoint>();
        foreach (var day in days)
        {
            var latest = bigThree.Select(lift => lift.Points.LastOrDefault(point => point.Date <= day)).ToList();
            if (latest.Any(point => point is null || day.DayNumber - point.Date.DayNumber > numbers.Card.StaleAfterDays) || weightOn(day) is not { } weight || weight.Kg <= 0)
            {
                continue;
            }

            var total = latest.Sum(point => point!.Value);
            var likelyKg = latest.Sum(point => point!.Likely);
            var share = Math.Sqrt(Math.Pow((double)(likelyKg / total), 2) + Math.Pow((double)(weight.BandKg / weight.Kg), 2));
            points.Add(new RelativePoint(
                day,
                total,
                weight.Kg,
                Math.Round(total / weight.Kg, 3, MidpointRounding.AwayFromZero),
                dots is null ? null : Dots(total, weight.Kg, dots),
                Math.Round((decimal)share, 4, MidpointRounding.AwayFromZero)));
        }

        return points;
    }

    /// <summary>DOTS points: total × 500 over the sex's polynomial in body weight (held to its range).</summary>
    public static decimal Dots(decimal totalKg, decimal bodyKg, DotsSettings settings)
    {
        var weight = (double)Math.Clamp(bodyKg, settings.MinKg, settings.MaxKg);
        var denominator = 0d;
        foreach (var coefficient in settings.Coefficients)
        {
            denominator = denominator * weight + (double)coefficient;
        }

        return Math.Round((decimal)((double)totalKg * 500 / denominator), 2, MidpointRounding.AwayFromZero);
    }

    /// <summary>
    /// Daniels' VDOT from a run run hard: the oxygen cost of its speed over the share of VO2 max that can be held for its
    /// time. Speed in metres a minute, time in minutes.
    /// </summary>
    public static double Vdot(decimal metres, int seconds)
    {
        var minutes = seconds / 60d;
        var speed = (double)metres / minutes;
        var cost = -4.60 + 0.182258 * speed + 0.000104 * speed * speed;
        var share = 0.8 + 0.1894393 * Math.Exp(-0.012778 * minutes) + 0.2989558 * Math.Exp(-0.1932605 * minutes);
        return cost / share;
    }

    /// <summary>The time, in whole seconds, a run of <paramref name="metres"/> takes at this VDOT flat out.</summary>
    public static int RunSeconds(double vdot, decimal metres)
    {
        // VDOT falls as the same distance takes longer, so halve the gap until the second is found.
        var fast = 30d;
        var slow = 60d * 60 * 24;
        for (var step = 0; step < 60; step++)
        {
            var middle = (fast + slow) / 2;
            if (Vdot(metres, (int)Math.Round(middle)) > vdot)
            {
                fast = middle;
            }
            else
            {
                slow = middle;
            }
        }

        return (int)Math.Round((fast + slow) / 2);
    }

    /// <summary>
    /// Estimated VO2 max on each run day: the best VDOT of the runs in the look-back, each a ticked-off set of a run
    /// exercise with a distance and a time in range. Easy runs read low, so the best one counts. The likely range grows
    /// with each whole week the best run is old.
    /// </summary>
    public static IReadOnlyList<Vo2Point> Vo2(IEnumerable<CardSet> sets, TrainingNumbers numbers)
    {
        var settings = numbers.Card.Vo2;
        var runs = sets
            .Where(row => settings.Exercises.Contains(row.ExerciseId) && row.Set.Counts
                && row.Set.Metres >= settings.MinMetres && row.Set.Seconds >= settings.MinSeconds && row.Set.Seconds <= settings.MaxSeconds)
            .Select(row => (row.Set.Date, Metres: row.Set.Metres!.Value, Seconds: row.Set.Seconds!.Value, Vdot: Vdot(row.Set.Metres!.Value, row.Set.Seconds!.Value)))
            .OrderBy(run => run.Date)
            .ToList();
        var points = new List<Vo2Point>();
        foreach (var day in runs.Select(run => run.Date).Distinct())
        {
            var best = runs
                .Where(run => run.Date <= day && day.DayNumber - run.Date.DayNumber < settings.LookBackDays)
                .MaxBy(run => run.Vdot);
            var weeksOld = (day.DayNumber - best.Date.DayNumber) / 7;
            var value = Math.Round((decimal)best.Vdot, 1, MidpointRounding.AwayFromZero);
            var likely = Math.Round(value * (settings.Likely + settings.LikelyPerWeekOld * weeksOld), 1, MidpointRounding.AwayFromZero);
            points.Add(new Vo2Point(day, value, likely, best.Date, best.Metres, best.Seconds, RunSeconds(best.Vdot, settings.FiveKMetres)));
        }

        return points;
    }

    /// <summary>The records each day's workouts set, over every exercise, against all the workouts before them.</summary>
    public static IReadOnlyDictionary<DateOnly, int> RecordsByDay(IEnumerable<CardSet> sets, Func<string, string> measureOf, TrainingNumbers numbers)
    {
        var byDay = new Dictionary<DateOnly, int>();
        foreach (var exercise in sets.GroupBy(row => row.ExerciseId))
        {
            var (days, _) = ExerciseHistory.Of(exercise.Select(row => row.Set), measureOf(exercise.Key), numbers);
            foreach (var day in days.Where(day => day.New.Count > 0))
            {
                byDay[day.Date] = byDay.GetValueOrDefault(day.Date) + day.New.Count;
            }
        }

        return byDay;
    }

    /// <summary>The seconds of cardio each day: the timed sets that count of exercises <paramref name="isCardio"/> says are cardio.</summary>
    public static IReadOnlyDictionary<DateOnly, int> CardioByDay(IEnumerable<CardSet> sets, Func<string, bool> isCardio) =>
        sets.Where(row => row.Set.Counts && row.Set.Seconds > 0 && isCardio(row.ExerciseId))
            .GroupBy(row => row.Set.Date)
            .ToDictionary(day => day.Key, day => day.Sum(row => row.Set.Seconds!.Value));

    /// <summary>
    /// The weeks with their cardio time, records, effort, totals so far and protein (by week start; a week without effort
    /// or protein has none, one without anything so far has zeros) added.
    /// </summary>
    public static IReadOnlyList<CardWeek> Weeks(
        IReadOnlyList<TrainingWeek> weeks,
        IReadOnlyDictionary<DateOnly, int> cardioByDay,
        IReadOnlyDictionary<DateOnly, int> recordsByDay,
        TrainingNumbers numbers,
        IReadOnlyDictionary<DateOnly, WeekEffort>? effortByWeek = null,
        IReadOnlyDictionary<DateOnly, WeekSoFar>? soFarByWeek = null,
        IReadOnlyDictionary<DateOnly, WeekProtein>? proteinByWeek = null)
    {
        int Sum(IReadOnlyDictionary<DateOnly, int> byDay, DateOnly start) =>
            byDay.Where(day => numbers.WeekStart(day.Key) == start).Sum(day => day.Value);
        var none = new Dictionary<string, CardMuscle>();
        return weeks
            .Select(week =>
            {
                var effort = effortByWeek?.GetValueOrDefault(week.Start);
                return new CardWeek(
                    week.Start, week.Workouts, week.Planned, week.Needed, week.Met, week.Sets, week.VolumeKg, week.Seconds,
                    Sum(cardioByDay, week.Start), Sum(recordsByDay, week.Start), effort?.Rir, effort?.Muscles ?? none,
                    soFarByWeek is null ? null : soFarByWeek.GetValueOrDefault(week.Start) ?? WeekSoFar.None,
                    week.Plans,
                    proteinByWeek?.GetValueOrDefault(week.Start));
            })
            .ToList();
    }

    /// <summary>
    /// Each week's totals up to the weekday <paramref name="today"/> is, by week start: on a Wednesday, every week's
    /// Monday to Wednesday. This week's are its totals; a past week's are what you'd done by the same day, so a week
    /// still going is held against your usual by today, not against whole weeks.
    /// </summary>
    public static IReadOnlyDictionary<DateOnly, WeekSoFar> SoFar(
        IEnumerable<WeekWorkout> workouts, IReadOnlyDictionary<DateOnly, int> cardioByDay, DateOnly today, TrainingNumbers numbers)
    {
        var upTo = today.DayNumber - numbers.WeekStart(today).DayNumber;
        bool ByToday(DateOnly day) => day.DayNumber - numbers.WeekStart(day).DayNumber <= upTo;
        var cardio = cardioByDay.Where(day => ByToday(day.Key))
            .GroupBy(day => numbers.WeekStart(day.Key))
            .ToDictionary(week => week.Key, week => week.Sum(day => day.Value));
        var byWeek = workouts.Where(workout => ByToday(workout.Date))
            .GroupBy(workout => numbers.WeekStart(workout.Date))
            .ToDictionary(week => week.Key, week => week.ToList());
        return byWeek.Keys.Union(cardio.Keys).ToDictionary(start => start, start =>
        {
            var done = byWeek.GetValueOrDefault(start) ?? [];
            return new WeekSoFar(
                done.Count, done.Sum(workout => workout.Sets), done.Sum(workout => workout.VolumeKg),
                done.Sum(workout => workout.Seconds ?? 0), cardio.GetValueOrDefault(start));
        });
    }

    /// <summary>
    /// Each week's effort, by week start: the average RIR of the working sets ticked off with one (to a tenth), and
    /// the sets per muscle of the sets that count (warm-ups left out; cardio and stretches don't count, as
    /// <see cref="MuscleVolume.Count"/> says).
    /// </summary>
    public static IReadOnlyDictionary<DateOnly, WeekEffort> Efforts(IEnumerable<CardSet> sets, ExerciseLibrary library, TrainingNumbers numbers) =>
        sets.Where(row => row.Set.Counts)
            .GroupBy(row => numbers.WeekStart(row.Set.Date))
            .ToDictionary(week => week.Key, week =>
            {
                var rirs = week.Where(row => row.Set.Scores && row.Set.Rir is not null).Select(row => (decimal)row.Set.Rir!.Value).ToList();
                var muscles = MuscleVolume.Count(week.Select(row => (row.Set.Date, row.ExerciseId, WorkoutRules.Worth(row.Set.Type))), library)
                    .ToDictionary(item => item.Muscle, item => new CardMuscle(item.Sets, item.Days), StringComparer.Ordinal);
                return new WeekEffort(rirs.Count > 0 ? Math.Round(rirs.Average(), 1, MidpointRounding.AwayFromZero) : null, muscles);
            });

    /// <summary>
    /// Each lift's muscles from the library, and whether it's an isolation lift; one the library doesn't say that of
    /// counts as compound. A lift it doesn't know works no muscle.
    /// </summary>
    public static IReadOnlyDictionary<string, LiftMuscles> MusclesOf(IEnumerable<string> exerciseIds, ExerciseLibrary library) =>
        exerciseIds.Distinct(StringComparer.Ordinal).ToDictionary(id => id, id =>
        {
            var exercise = library.Find(id);
            var main = exercise?.PrimaryMuscles.Distinct(StringComparer.Ordinal).ToList() ?? [];
            var helping = exercise?.SecondaryMuscles.Distinct(StringComparer.Ordinal).Except(main, StringComparer.Ordinal).ToList() ?? [];
            return new LiftMuscles(main, helping, exercise?.Mechanic == "isolation");
        }, StringComparer.Ordinal);

    /// <summary>
    /// The diet phases from the targets' history (oldest first, one a date): a target's calories under
    /// <see cref="PhaseSettings.CutBelow"/> of its burn is a cut, over <see cref="PhaseSettings.BulkAbove"/> a bulk,
    /// else maintaining. Each holds until the next target, the last until <paramref name="today"/>; runs of the same
    /// kind join.
    /// </summary>
    public static IReadOnlyList<DietPhase> Phases(IReadOnlyList<(DateOnly Date, int Kcal, int Tdee)> targets, DateOnly today, PhaseSettings settings)
    {
        var phases = new List<DietPhase>();
        for (var i = 0; i < targets.Count; i++)
        {
            var (date, kcal, tdee) = targets[i];
            if (date > today)
            {
                break;
            }

            var to = i + 1 < targets.Count && targets[i + 1].Date <= today ? targets[i + 1].Date.AddDays(-1) : today;
            if (to < date)
            {
                continue;
            }

            var share = tdee > 0 ? (decimal)kcal / tdee : 1m;
            var kind = share < settings.CutBelow ? DietPhases.Cut : share > settings.BulkAbove ? DietPhases.Bulk : DietPhases.Maintain;
            if (phases.Count > 0 && phases[^1].Kind == kind)
            {
                phases[^1] = phases[^1] with { To = to };
            }
            else
            {
                phases.Add(new DietPhase(kind, date, to));
            }
        }

        return phases;
    }
}
