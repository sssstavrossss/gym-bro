using GymBro.Api.Data;
using GymBro.Api.Training;

namespace GymBro.Api.Ai;

/// <summary>A week, Monday to Sunday. The parts not allowed are null and named in <see cref="AiAnswer.LeftOut"/>.</summary>
public sealed record AiWeekAnswer(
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

/// <summary>One week in short, for a connected AI (README → Connected AIs): the first thing it reads.</summary>
public static class AiWeek
{
    public static async Task<AiWeekAnswer> ReadAsync(
        AppDbContext db, AiPerson person, DateOnly start, bool withFood, bool withTraining, CancellationToken cancellationToken)
    {
        var end = start.AddDays(6);
        var days = new AiDays(start, end < person.Today ? end : person.Today);
        var food = withFood ? await AiFood.ReadAsync(db, person, days, withFoods: false, cancellationToken) : null;
        var weight = withFood ? await AiWeight.ReadAsync(db, person, days, cancellationToken) : null;
        List<string> leftOut = [.. withFood ? [] : (string[])["food", "weight"], .. withTraining ? [] : (string[])["training"]];
        return person.Sign(new AiWeekAnswer(
            start,
            end,
            end < person.Today,
            food is null ? null : new AiWeekFood(food.DaysLogged, food.Averages),
            weight is null ? null : new AiWeekWeight(weight.WeighIns.Count, weight.TrendAtEnd, weight.TrendChangeKg, weight.TrendKgPerWeek, weight.Goal),
            withTraining ? await TrainingAsync(db, person, days, cancellationToken) : null)
        {
            LeftOut = leftOut.Count == 0 ? null : leftOut,
        });
    }

    private static async Task<AiWeekTraining> TrainingAsync(AppDbContext db, AiPerson person, AiDays days, CancellationToken cancellationToken)
    {
        var numbers = TrainingNumbers.Current;
        var workouts = await AiWorkouts.ReadAsync(db, person, days, withSets: false, withNotes: false, cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, person.UserId, cancellationToken);
        var history = await PlanWeeks.LoadAsync(db, person.UserId, days.From, person.Today, numbers, cancellationToken);
        var lines = await PlanWeeks.ReadAsync(db, person.UserId, history, days.From, person.Today, numbers, life, cancellationToken);
        var records = TrainingCard.RecordsByDay(await CardSets.LoadAsync(db, person.UserId, days.To, cancellationToken), CardSets.MeasureOf, numbers);
        return new AiWeekTraining(
            workouts.Done,
            records.Where(day => day.Key >= days.From && day.Key <= days.To).Sum(day => day.Value),
            [
                .. lines.GetValueOrDefault(days.From, []).Select(line => new AiWeekPlan(
                    AiPlans.NameOf(line.Name, line.Kind, line.Split), line.Days.Count, line.Done, line.Extra == 0 ? null : line.Extra,
                    line.Unit == PlanWeekUnits.Sets ? "sets" : "minutes", line.Planned, line.Amount)),
            ],
            [.. workouts.Workouts.Select(row => new AiWeekWorkout(row.Date, row.Name, row.Kind, row.Skipped, row.Minutes, row.Sets, row.Effort))]);
    }
}
