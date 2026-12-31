using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using GymBro.Api.Progress;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>The active plans together: their days a week, and the first one's start.</summary>
public sealed record CardPlan(int Days, DateOnly StartDate);

/// <summary>
/// Home's Training numbers card over a range (docs/training.md → Training numbers card), in one read of the person's done
/// workouts, weigh-ins, food days and targets: the weeks with cardio time and records, each lift's est. max per day (light
/// days marked), the big three's total for their weight, estimated VO2 max from runs, the picks, each week's effort, sets
/// per muscle and protein, each lift's muscles, the diet phases from the targets' history, and how steep a cut going now
/// is. Worked out on each request; nothing estimated is stored. A connected AI's Strength answer reads the same numbers.
/// </summary>
public sealed record CardNumbers(
    string Range,
    DateOnly From,
    DateOnly To,
    DateOnly? Earliest,
    CardPlan? Plan,
    IReadOnlyList<CardWeek> Weeks,
    WeeksRun Run,
    IReadOnlyList<CardLift> Lifts,
    IReadOnlyDictionary<string, string> Names,
    IReadOnlyList<string> BigThree,
    IReadOnlyList<string> Picks,
    string? Sex,
    IReadOnlyList<RelativePoint> Relative,
    IReadOnlyList<Vo2Point> Vo2,
    IReadOnlyDictionary<string, LiftMuscles> Muscles,
    IReadOnlyList<DietPhase> Phases,
    DietNow? Diet)
{
    /// <summary>What everyone weighs in numbers worked out without food and weight. It stands for nobody's weight.</summary>
    private static readonly BodyWeight StandIn = new(75, 0);

    /// <summary>
    /// <paramref name="range"/> is one <see cref="ProgressMath.TryRange"/> gave. Without <paramref name="foodAndWeight"/>,
    /// for an AI that may not see them, no weigh-in, target or food is read, so nothing in the answer can give them away.
    /// The body-weight lifts are then worked out from <see cref="StandIn"/>: their reps are real and their kg aren't. The
    /// weeks come without what was planned, and there's no <see cref="Diet"/>.
    /// </summary>
    public static async Task<CardNumbers> ReadAsync(AppDbContext db, string userId, DateOnly today, string range, CancellationToken cancellationToken, bool foodAndWeight = true)
    {
        var numbers = TrainingNumbers.Current;
        var library = ExerciseCatalog.Current;
        var done = db.WorkoutSessions.AsNoTracking().Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today);
        var sessions = await done.Select(row => new { row.Id, row.LocalDate, row.StartedAt, row.EndedAt }).ToListAsync(cancellationToken);
        var earliest = sessions.Count > 0 ? sessions.Min(row => row.LocalDate) : (DateOnly?)null;
        var from = ProgressMath.WindowStart(today, range, earliest);
        var weekFrom = numbers.WeekStart(from);

        // Every set of every done workout: records are measured against all the workouts before, and a total carries
        // each lift's last est. max forward.
        var sets = await CardSets.LoadAsync(db, userId, today, cancellationToken);

        var weighIns = await db.WeighIns.AsNoTracking()
            .Where(row => foodAndWeight && row.UserId == userId && row.LocalDate <= today)
            .OrderBy(row => row.LocalDate)
            .Select(row => new { row.LocalDate, row.Kg })
            .ToListAsync(cancellationToken);
        var trend = TrendWeight.Compute(weighIns.Select(row => (row.LocalDate, row.Kg)).ToList(), today)
            .Days.Where(day => !day.Gap).ToDictionary(day => day.Date, day => new BodyWeight(day.TrendKg, day.BandKg));
        BodyWeight? WeightOn(DateOnly day) => foodAndWeight ? trend.GetValueOrDefault(day) : StandIn;

        var profile = await db.Profiles.AsNoTracking()
            .Where(row => row.UserId == userId)
            .Select(row => new { row.Sex, row.BigThree, row.CardLifts })
            .FirstOrDefaultAsync(cancellationToken);
        // Every active plan's days (one plan per kind, all at once).
        var plans = await db.TrainingPlans.AsNoTracking().Active()
            .Where(row => row.UserId == userId)
            .Select(row => new PlanDays(row.Weekdays, row.StartDate, row.Id, row.Kind))
            .ToListAsync(cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, userId, cancellationToken);

        var lifts = TrainingCard.Lifts(sets, CardSets.MeasureOf, WeightOn, numbers);
        var (bigThree, picked) = TrainingCard.Picks(profile?.BigThree, profile?.CardLifts, lifts, numbers);
        var bigLifts = bigThree.Select(id => lifts.FirstOrDefault(lift => lift.ExerciseId == id)).ToList();
        var relative = bigLifts.All(lift => lift is not null)
            ? TrainingCard.Relative(bigLifts!, WeightOn, profile?.Sex, numbers)
            : [];

        var bySession = sets.Where(row => row.Set.Counts).ToLookup(row => row.Set.WorkoutId);
        var workouts = sessions
            .Where(row => row.LocalDate >= weekFrom)
            .Select(row =>
            {
                var counted = bySession[row.Id].Select(item => item.Set).ToList();
                int? seconds = row.StartedAt is { } start && row.EndedAt is { } end ? (int)(end - start).TotalSeconds : null;
                return new WeekWorkout(
                    row.LocalDate,
                    seconds,
                    counted.Sum(set => WorkoutRules.Worth(set.Type)),
                    counted.Sum(set => set.Reps ?? 0),
                    counted.Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0)),
                    counted.Where(set => set.Kg is null).Sum(set => set.Metres ?? 0));
            })
            .ToList();
        var cardioByDay = TrainingCard.CardioByDay(sets, id => library.Find(id)?.Category == "cardio");
        var history = await PlanWeeks.LoadAsync(db, userId, weekFrom, today, numbers, cancellationToken, everyPlan: true);
        // What was planned can follow the diet, so it's read from the targets too.
        var lines = foodAndWeight ? await PlanWeeks.ReadAsync(db, userId, history, weekFrom, today, numbers, life, cancellationToken) : null;
        var trainingWeeks = TrainingWeeks.Of(workouts, weekFrom, today, plans, numbers, life)
            .Select(week => week with { Plans = lines?.GetValueOrDefault(week.Start) })
            .ToList();

        // The targets' history, for each week's protein and the diet phases under the Strength chart.
        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => foodAndWeight && row.UserId == userId && row.EffectiveDate <= today)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.ProteinGrams, row.Tdee })
            .ToListAsync(cancellationToken);
        var food = await db.LogEntries.AsNoTracking()
            .Where(row => foodAndWeight && row.UserId == userId && row.DeletedAt == null && row.LocalDate >= weekFrom && row.LocalDate <= today)
            .GroupBy(row => row.LocalDate)
            .Select(group => new { Date = group.Key, Kcal = group.Sum(row => row.Kcal), Protein = group.Sum(row => row.Protein) })
            .ToListAsync(cancellationToken);

        var weeks = TrainingCard.Weeks(
            trainingWeeks,
            cardioByDay,
            TrainingCard.RecordsByDay(sets, CardSets.MeasureOf, numbers),
            numbers,
            TrainingCard.Efforts(sets.Where(row => row.Set.Date >= weekFrom), library, numbers),
            TrainingCard.SoFar(workouts, cardioByDay, today, numbers),
            ProteinWeeks.Of(
                food.Select(day => (day.Date, day.Kcal, day.Protein)).ToList(),
                targets.Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams)).ToList(),
                WeightOn,
                trainingWeeks.Select(week => week.Start),
                today,
                numbers));
        var phases = TrainingCard.Phases(targets.Select(row => (row.EffectiveDate, row.Kcal, row.Tdee)).ToList(), today, numbers.Card.Phases);

        var shown = bigThree.Concat(picked).ToHashSet();
        var planRir = PlanWeeks.RirByDay(history);
        return new CardNumbers(
            Range: range,
            From: from,
            To: today,
            Earliest: earliest,
            Plan: plans.Count == 0 ? null : new CardPlan(plans.Sum(item => item.Weekdays.Distinct().Count()), plans.Min(item => item.StartDate)),
            Weeks: weeks,
            Run: TrainingWeeks.Run(sessions.Select(row => row.LocalDate), today, plans, numbers, life),
            Lifts: LightWeeks.Mark(lifts, LightWeeks.Days(lifts, history, life, today, numbers))
                .Select(lift => lift with
                {
                    Points = lift.Points.Where(point => point.Date >= from)
                        .Select(point => planRir.TryGetValue(point.Date, out var rir) ? point with { PlanRir = rir } : point)
                        .ToList(),
                })
                .Where(lift => lift.Points.Count > 0 || shown.Contains(lift.ExerciseId))
                .ToList(),
            Names: lifts.Select(lift => lift.ExerciseId).Concat(shown).Distinct()
                .ToDictionary(id => id, id => library.Find(id)?.Name ?? id),
            BigThree: bigThree,
            Picks: picked,
            Sex: profile?.Sex is Sexes.Male or Sexes.Female ? profile.Sex : null,
            Relative: relative.Where(point => point.Date >= from).ToList(),
            Vo2: TrainingCard.Vo2(sets, numbers).Where(point => point.Date >= from).ToList(),
            Muscles: TrainingCard.MusclesOf(lifts.Select(lift => lift.ExerciseId), library),
            Phases: phases.Where(phase => phase.To >= from).ToList(),
            Diet: foodAndWeight ? await SteepCut.ReadAsync(db, userId, today, phases.LastOrDefault(), sessions.Select(row => row.LocalDate).ToList(), life, numbers, cancellationToken) : null);
    }
}
