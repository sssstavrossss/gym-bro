using GymBro.Api.Data;
using GymBro.Api.Training;

namespace GymBro.Api.Ai;

/// <summary>A week, Monday to Sunday. The parts not allowed are null and named in <see cref="AiAnswer.LeftOut"/>.</summary>
public record AiWeekAnswer(
    DateOnly WeekStart,
    DateOnly WeekEnd,
    bool WeekIsOver,
    AiWeekFood? Food,
    AiWeekWeight? Weight,
    AiWeekTraining? Training) : AiAnswer;

public sealed record AiWeekFood(int DaysLogged, AiFoodAverages? Averages);

public sealed record AiWeekWeight(int WeighIns, AiTrend? Trend, decimal? TrendChangeKg, decimal? TrendKgPerWeek, AiGoal? Goal);

/// <param name="Records">Bests beaten, every kind of best counted, as on Home's Training numbers card.</param>
public sealed record AiWeekTraining(int WorkoutsDone, int Records, IReadOnlyList<AiWeekPlan> Plans, IReadOnlyList<AiWeekWorkout> Workouts);

/// <summary>A plan's week: the workouts and the <paramref name="Unit"/> ("sets" or "minutes") it planned, and what got done.</summary>
public sealed record AiWeekPlan(string Name, int WorkoutsPlanned, int WorkoutsDone, int? Extra, string Unit, int Planned, decimal Done);

public sealed record AiWeekWorkout(DateOnly Date, string? Name, string Kind, bool? Skipped, int? Minutes, decimal? Sets, string? Effort);

/// <summary>
/// The week as its card shows it: what get_week answers, day by day and next to the week before. Chats keep the answer
/// they got and draw it again with the newest card, so a name here may be added but never changed or dropped.
/// </summary>
public sealed record AiShownWeek : AiWeekAnswer
{
    public AiShownWeek(AiWeekAnswer week)
        : base(week)
    {
    }

    /// <summary>All seven, those still to come too.</summary>
    public required IReadOnlyList<AiShownDay> Days { get; init; }

    public required AiWeekBefore Before { get; init; }

    /// <summary>Where the app shows more. Null when the server doesn't know the app's address.</summary>
    public string? OpenAt { get; init; }
}

/// <param name="Kcal">Null with nothing logged, which is unknown and not 0.</param>
/// <param name="WorkoutsLeft">Planned for this day and not done, or not done yet.</param>
public sealed record AiShownDay(
    DateOnly Date, decimal? Kcal, int? KcalTarget, decimal? ProteinG, int? ProteinTargetG, bool? Fasting, decimal? TrendKg, int? WorkoutsDone, int? WorkoutsLeft);

public sealed record AiWeekBefore(AiWeekFood? Food, AiWeekWeight? Weight, AiWeekTraining? Training);

/// <summary>One week in short, for a connected AI (README → Connected AIs): the first thing it reads.</summary>
public static class AiWeek
{
    public static async Task<AiWeekAnswer> ReadAsync(
        AppDbContext db, AiPerson person, DateOnly start, bool withFood, bool withTraining, CancellationToken cancellationToken) =>
        (await ReadPartsAsync(db, person, start, withFood, withTraining, cancellationToken)).Answer;

    /// <summary>The week for its card. The week before is read the same way, as it stood on its own last day.</summary>
    public static async Task<AiShownWeek> ReadShownAsync(
        AppDbContext db, AiPerson person, DateOnly start, bool withFood, bool withTraining, string? openAt, CancellationToken cancellationToken)
    {
        var week = await ReadPartsAsync(db, person, start, withFood, withTraining, cancellationToken);
        var before = (await ReadPartsAsync(db, person, start.AddDays(-7), withFood, withTraining, cancellationToken)).Answer;
        return new AiShownWeek(week.Answer)
        {
            Days = [.. Enumerable.Range(0, 7).Select(day => week.Day(start.AddDays(day)))],
            Before = new AiWeekBefore(before.Food, before.Weight, before.Training),
            OpenAt = openAt,
        };
    }

    private static async Task<Parts> ReadPartsAsync(
        AppDbContext db, AiPerson person, DateOnly start, bool withFood, bool withTraining, CancellationToken cancellationToken)
    {
        var end = start.AddDays(6);
        var days = new AiDays(start, end < person.Today ? end : person.Today);
        var (food, targetOn) = withFood ? await AiFood.ReadWithTargetsAsync(db, person, days, withFoods: false, cancellationToken) : default;
        var (weight, line) = withFood ? await AiWeight.ReadWithLineAsync(db, person, days, cancellationToken) : default;
        var (training, left) = withTraining ? await TrainingAsync(db, person, days, cancellationToken) : default;
        List<string> leftOut = [.. withFood ? [] : (string[])["food", "weight"], .. withTraining ? [] : (string[])["training"]];
        var answer = person.Sign(new AiWeekAnswer(
            start,
            end,
            end < person.Today,
            food is null ? null : new AiWeekFood(food.DaysLogged, food.Averages),
            weight is null ? null : new AiWeekWeight(weight.WeighIns.Count, weight.TrendAtEnd, weight.TrendChangeKg, weight.TrendKgPerWeek, weight.Goal),
            training)
        {
            LeftOut = leftOut.Count == 0 ? null : leftOut,
        });
        return new Parts(answer, food?.Days, targetOn, line, left);
    }

    /// <summary>The week's training, and how many workouts are left on each of its days.</summary>
    private static async Task<(AiWeekTraining Week, IReadOnlyDictionary<DateOnly, int> Left)> TrainingAsync(
        AppDbContext db, AiPerson person, AiDays days, CancellationToken cancellationToken)
    {
        var numbers = TrainingNumbers.Current;
        var workouts = await AiWorkouts.ReadAsync(db, person, days, withSets: false, withNotes: false, cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, person.UserId, cancellationToken);
        var history = await PlanWeeks.LoadAsync(db, person.UserId, days.From, person.Today, numbers, cancellationToken);
        var plans = (await PlanWeeks.ReadAsync(db, person.UserId, history, days.From, person.Today, numbers, life, cancellationToken)).GetValueOrDefault(days.From, []);
        var records = TrainingCard.RecordsByDay(await CardSets.LoadAsync(db, person.UserId, days.To, cancellationToken), CardSets.MeasureOf, numbers);
        var week = new AiWeekTraining(
            workouts.Done,
            records.Where(day => day.Key >= days.From && day.Key <= days.To).Sum(day => day.Value),
            [
                .. plans.Select(line => new AiWeekPlan(
                    AiPlans.NameOf(line.Name, line.Kind, line.Split), line.Days.Count, line.Done, line.Extra == 0 ? null : line.Extra,
                    line.Unit == PlanWeekUnits.Sets ? "sets" : "minutes", line.Planned, line.Amount)),
            ],
            [.. workouts.Workouts.Select(row => new AiWeekWorkout(row.Date, row.Name, row.Kind, row.Skipped, row.Minutes, row.Sets, row.Effort))]);
        var doneOn = history.Sessions
            .Where(row => row.Status == WorkoutStatuses.Done && PlanWeeks.InSequence(row))
            .ToLookup(row => row.PlanId, row => row.Date);
        return (week, plans.SelectMany(plan => LeftOn(plan, doneOn[plan.PlanId])).CountBy(date => date).ToDictionary());
    }

    /// <summary>
    /// The planned days a plan still misses a workout on. A workout done on another day than planned counts for the
    /// plan, so only as many as the week is short of, the latest ones.
    /// </summary>
    private static IEnumerable<DateOnly> LeftOn(PlanWeekLine plan, IEnumerable<DateOnly> done) =>
        plan.Days.Except(done).TakeLast(Math.Max(0, plan.Days.Count - plan.Done));

    /// <summary>A week's answer and what it was made from, day by day. What isn't allowed is null.</summary>
    private sealed record Parts(
        AiWeekAnswer Answer, IReadOnlyList<AiFoodDay>? Food, Func<DateOnly, AiTarget?>? TargetOn, IReadOnlyDictionary<DateOnly, AiTrend>? Trend, IReadOnlyDictionary<DateOnly, int>? Left)
    {
        private readonly Dictionary<DateOnly, int> done = (Answer.Training?.Workouts ?? [])
            .Where(workout => workout.Skipped is not true)
            .CountBy(workout => workout.Date)
            .ToDictionary();

        public AiShownDay Day(DateOnly date)
        {
            var food = Food?.FirstOrDefault(day => day.Date == date);
            var target = TargetOn?.Invoke(date);
            return new AiShownDay(
                date,
                food?.Eaten?.Kcal, target?.Kcal, food?.Eaten?.ProteinG, target?.ProteinG, food?.Fasting,
                Trend?.GetValueOrDefault(date)?.Kg,
                Some(done.GetValueOrDefault(date)),
                Some(Left?.GetValueOrDefault(date) ?? 0));
        }

        private static int? Some(int count) => count == 0 ? null : count;
    }
}
