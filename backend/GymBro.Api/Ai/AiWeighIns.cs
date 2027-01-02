using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using GymBro.Api.Nutrition;
using GymBro.Api.Profiles;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>How a weigh-in put together by talking stands.</summary>
public static class AiWeighInStates
{
    /// <summary>It can be logged.</summary>
    public const string Draft = "draft";

    public const string Logged = "logged";

    /// <summary>It was logged, and a later one took its place.</summary>
    public const string Replaced = "replaced";

    /// <summary>It was logged, and that day's weigh-in was changed since, in the app or by another AI.</summary>
    public const string Changed = "changed";

    /// <summary>It isn't logged and can't be: there is a newer one.</summary>
    public const string Older = "older";

    /// <summary>It isn't logged and can't be: its day is too long ago by now.</summary>
    public const string Late = "late";
}

/// <summary>What the AI says the scale showed. What's left out of a correction is as in the one it corrects.</summary>
public sealed record AiWeighInAsk(decimal Weight, string Unit, string? Date, string? InsteadOf);

/// <param name="State">One of <see cref="AiWeighInStates"/>.</param>
/// <param name="Says">What became of it, or what logging it does, in words for the person. Null when there's nothing to say.</param>
/// <param name="Asks">What to ask the person before it's logged: the number is far from the others, or the AI can't see them.</param>
/// <param name="WeighIn">Null for one that isn't kept any more.</param>
/// <param name="Graph">The app's weight graph with this weigh-in in it. Only a card gets it.</param>
public sealed record AiWeighInAnswer(
    string State,
    string? Says,
    string? Asks,
    bool CanUndo,
    AiWeighInShown? WeighIn,
    string? ToUseIt = null,
    string? OpenAt = null,
    IReadOnlyList<WeightChartPoint>? Graph = null) : AiAnswer;

/// <summary>A weigh-in with what it does to the trend, whether it's logged yet or not.</summary>
/// <param name="LastBefore">The weigh-in before its day.</param>
/// <param name="TrendBefore">Today's trend without it. None after a long break, when the trend starts over.</param>
/// <param name="ExpectedKg">What the scale would show that day, going by the last weigh-in and the food since.</param>
/// <param name="TakesThePlace">Logging it takes another out of the log.</param>
public sealed record AiWeighInShown(
    Guid Id,
    DateOnly Date,
    decimal Kg,
    AiReading? LastBefore = null,
    AiTrend? TrendBefore = null,
    AiTrend? TrendWithIt = null,
    bool? TrendStartsOver = null,
    decimal? ExpectedKg = null,
    bool? TakesThePlace = null);

/// <summary>A day's weigh-in at one moment. With another time it's another one, even when the weight is the same.</summary>
public sealed record AiWeighInThere(decimal Kg, DateTimeOffset At);

/// <summary>What logging a weigh-in did to a day: what was there, and what it left. Null is no weigh-in.</summary>
public sealed record AiWeighInChange(DateOnly Date, AiWeighInThere? Was, AiWeighInThere? Now);

/// <summary>
/// Logging a weigh-in by talking (README → Connected AIs): put it together, log it, and take it back. A day keeps one
/// weigh-in, so another for that day takes its place, and a correction can move it to another day. Every step can be
/// asked for twice: the second time changes nothing.
/// </summary>
public static class AiWeighIns
{
    private const string Correct = "When they correct it, before or after logging, prepare it again with this `id` as `insteadOf`. A weigh-in on another day is a new one, without `insteadOf`.";

    private const string LogOnCard = $"Nothing is logged yet. The person logs it with the button on the card. You can't log it, so don't say you did. When `asks` is there, ask them that too. {Correct} If they see no card, they log it in Gym Bro.";

    private const string LogWhenAsked = $"Nothing is logged yet, so say so. Tell them the weight and the day, and what `says` holds. Ask whether to log it, and call log_weigh_in with this `id` only after they say yes. When `asks` is there, ask that, and pass `sure` only after they say the number is right. {Correct}";

    private const string LogInApp = $"Nothing is logged yet, so say so. Tell them the weight and the day, and what `says` and `asks` hold. Then call ask_to_log_weigh_in with this `id`: their app asks them whether to log it, so don't ask that yourself. It's logged only once they agree there. {Correct}";

    private static readonly AiWeighInAnswer NotKept =
        new(AiWeighInStates.Older, "This one isn't kept any more. If you logged it, it's in Gym Bro.", Asks: null, CanUndo: false, WeighIn: null);

    /// <summary>A weigh-in among the connection's others, and the person's log.</summary>
    /// <param name="Others">All that the connection keeps, this one too, newest first.</param>
    private sealed record Found(AiWeighIn Row, IReadOnlyList<AiWeighIn> Others, IReadOnlyDictionary<DateOnly, AiWeighInThere> Log, DateOnly Today, bool SeesWeight)
    {
        public string State => this switch
        {
            _ when Stands(Row) => AiWeighInStates.Logged,
            { Row.LoggedAt: not null } when Newer.Any(row => row.LoggedAt is not null) || Others.Any(row => row.LocalDate == Row.LocalDate && Stands(row)) => AiWeighInStates.Replaced,
            { Row.LoggedAt: not null } when There is not null => AiWeighInStates.Changed,
            _ when Newer.Any() => AiWeighInStates.Older,
            { IsThereAlready: true } => AiWeighInStates.Logged,
            _ when WeighInRules.RejectDay(Row.LocalDate, Today, There is not null) is not null => AiWeighInStates.Late,
            _ => AiWeighInStates.Draft,
        };

        public AiWeighInThere? There => Log.GetValueOrDefault(Row.LocalDate);

        /// <summary>The version of it that's in the log on another day, for this one to take out of there.</summary>
        public AiWeighIn? MovesFrom => Others.FirstOrDefault(row => row.WeighInId == Row.WeighInId && row.LocalDate != Row.LocalDate && Stands(row));

        /// <summary>The day that still has what this one corrects, when it wasn't logged here and so isn't taken out.</summary>
        public DateOnly? StaysOn => SeesWeight && MovesFrom is null
            ? Others.FirstOrDefault(row => row.WeighInId == Row.WeighInId && row.Number < Row.Number && row.LocalDate != Row.LocalDate && Log.GetValueOrDefault(row.LocalDate)?.Kg == row.Kg)?.LocalDate
            : null;

        /// <summary>The same weight is there without it. An AI that can't see the weight isn't told.</summary>
        public bool IsThereAlready => SeesWeight && There?.Kg == Row.Kg && MovesFrom is null;

        public bool TakesThePlace => State == AiWeighInStates.Draft && (There is not null || MovesFrom is not null);

        /// <summary>What Undo puts back: the days it changed, unless they were changed again since.</summary>
        public IReadOnlyList<AiWeighInChange> Back => Stands(Row) ? [.. ChangesOf(Row).Where(change => Log.GetValueOrDefault(change.Date) == change.Now)] : [];

        /// <summary>The app keeps a person's only weigh-in, so Undo does too.</summary>
        public bool IsTheOnlyOne => With(Log, Back.Select(change => (change.Date, change.Was))).Count == 0;

        public bool CanUndo => Stands(Row) && !IsTheOnlyOne;

        private IEnumerable<AiWeighIn> Newer => Others.Where(row => row.Number > Row.Number
            && (row.WeighInId == Row.WeighInId || (row.LocalDate == Row.LocalDate && !Others.Any(later => later.WeighInId == row.WeighInId && later.Number > row.Number))));

        /// <summary>What logging it at <paramref name="at"/> does.</summary>
        public IReadOnlyList<AiWeighInChange> ToMake(DateTimeOffset at)
        {
            var own = new AiWeighInChange(Row.LocalDate, There, new AiWeighInThere(Row.Kg, at));
            return MovesFrom is { } from ? [new AiWeighInChange(from.LocalDate, Log[from.LocalDate], BeforeIt(from)), own] : [own];
        }

        private bool Stands(AiWeighIn row) => row.LoggedAt is { } at && Log.GetValueOrDefault(row.LocalDate) == new AiWeighInThere(row.Kg, at);

        /// <summary>What a day held before any version of this weigh-in was logged there.</summary>
        private AiWeighInThere? BeforeIt(AiWeighIn row)
        {
            var was = ChangesOf(row).FirstOrDefault(change => change.Date == row.LocalDate)?.Was;
            var earlier = was is null ? null : Others.FirstOrDefault(other => other.Number < row.Number
                && other.WeighInId == row.WeighInId && other.LocalDate == row.LocalDate && other.Kg == was.Kg && other.LoggedAt == was.At);
            return earlier is null ? was : BeforeIt(earlier);
        }
    }

    public static async Task<AiWeighInAnswer> PrepareAsync(
        AppDbContext db, AiPerson person, AiCaller caller, AiWeighInAsk ask, string? openAt, CancellationToken cancellationToken)
    {
        if (!await db.Profiles.AnyAsync(row => row.UserId == person.UserId, cancellationToken))
        {
            throw new McpException(LogEntryRules.NeedProfile);
        }

        var unit = ask.Unit.Trim().ToLowerInvariant();
        if (!Units.IsWeight(unit))
        {
            throw new McpException("`unit` must be kg or lb.");
        }

        var kg = WeightUnits.ToKg(ask.Weight, unit);
        if (!WeighInRules.Allowed(kg))
        {
            throw new McpException(WeighInRules.RangeMessage);
        }

        var corrected = ask.InsteadOf is null ? null
            : (await FindAsync(db, person, caller, ask.InsteadOf, cancellationToken))?.Row
                ?? throw new McpException("The weigh-in in `insteadOf` isn't one from prepare_weigh_in, or isn't kept any more. Prepare it without `insteadOf`: another for the same day takes the place of the one there.");
        var date = AiDays.Date(ask.Date, "date") ?? corrected?.LocalDate ?? person.Today;
        var there = await db.WeighIns.AnyAsync(row => row.UserId == person.UserId && row.LocalDate == date, cancellationToken);
        if (WeighInRules.RejectDay(date, person.Today, there) is { } wrong)
        {
            throw new McpException(wrong);
        }

        var id = Guid.NewGuid();
        db.AiWeighIns.Add(new AiWeighIn
        {
            Id = id,
            ConnectionId = caller.ConnectionId,
            UserId = caller.UserId,
            WeighInId = corrected?.WeighInId ?? id,
            LocalDate = date,
            Kg = kg,
            Said = unit == UnitOf(person) ? null : WeightUnits.AsSaid(ask.Weight, unit),
        });
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(row => row.LoggedAt == null)
            .OrderByDescending(row => row.Number)
            .Skip(AiLimits.DraftsKept)
            .ExecuteDeleteAsync(cancellationToken);
        var made = (await FindAsync(db, person, caller, id.ToString(), cancellationToken))!;
        return await AnswerAsync(db, person, caller, made, openAt, cancellationToken) with { ToUseIt = caller.ByYes(LogWhenAsked, LogOnCard, LogInApp) };
    }

    public static async Task<AiWeighInAnswer> LookAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string weighIn, string? openAt, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        return await FindAsync(db, person, caller, weighIn, cancellationToken) is { } found
            ? await AnswerAsync(db, person, caller, found, openAt, cancellationToken)
            : person.Sign(NotKept);
    }

    /// <param name="sure">The person was asked what <see cref="AiWeighInAnswer.Asks"/> has, and the number is right.</param>
    public static async Task<AiWeighInAnswer> LogAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string weighIn, bool sure, TimeProvider clock, string? openAt, CancellationToken cancellationToken)
    {
        await using var hold = await AiHold.BeginAsync(db, person.UserId, cancellationToken);
        var days = await HoldDaysAsync(db, person.UserId, cancellationToken);
        var found = await FindAsync(db, person, caller, weighIn, cancellationToken);
        if (found is not { State: AiWeighInStates.Draft } || (!sure && Asks(found, UnitOf(person)) is not null))
        {
            caller.ChangedNothing();
            return found is null ? person.Sign(NotKept) : await AnswerAsync(db, person, caller, found, openAt, cancellationToken);
        }

        var at = AsStored(clock.GetUtcNow());
        var changes = found.ToMake(at);
        Put(db, person.UserId, days, changes.Select(change => (change.Date, change.Now)));
        found.Row.Changes = JsonSerializer.Serialize(changes, AiServer.Json);
        found.Row.LoggedAt = at;
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(row => row.LoggedAt != null)
            .OrderByDescending(row => row.LoggedAt)
            .Skip(AiLimits.LoggedKept)
            .ExecuteDeleteAsync(cancellationToken);
        var answer = await AnswerAsync(db, person, caller, (await FindAsync(db, person, caller, weighIn, cancellationToken))!, openAt, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return answer;
    }

    public static async Task<AiWeighInAnswer> UndoAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string weighIn, string? openAt, CancellationToken cancellationToken)
    {
        await using var hold = await AiHold.BeginAsync(db, person.UserId, cancellationToken);
        var days = await HoldDaysAsync(db, person.UserId, cancellationToken);
        var found = await FindAsync(db, person, caller, weighIn, cancellationToken);
        if (found is not { CanUndo: true })
        {
            caller.ChangedNothing();
            return found is null ? person.Sign(NotKept) : await AnswerAsync(db, person, caller, found, openAt, cancellationToken);
        }

        var done = Undone(found, UnitOf(person));
        Put(db, person.UserId, days, found.Back.Select(change => (change.Date, change.Was)));
        (found.Row.Changes, found.Row.LoggedAt) = (null, null);
        await db.SaveChangesAsync(cancellationToken);
        var answer = await AnswerAsync(db, person, caller, (await FindAsync(db, person, caller, weighIn, cancellationToken))!, openAt, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return answer with { Says = answer.State == AiWeighInStates.Older ? $"{done} {answer.Says}" : done };
    }

    /// <summary>The person's weigh-ins, held until the transaction ends: the app can't change one meanwhile.</summary>
    private static async Task<Dictionary<DateOnly, WeighIn>> HoldDaysAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        await db.WeighIns
            .FromSql($"SELECT * FROM weigh_ins WHERE user_id = {userId} ORDER BY id FOR UPDATE")
            .ToDictionaryAsync(row => row.LocalDate, cancellationToken);

    private static void Put(AppDbContext db, string userId, Dictionary<DateOnly, WeighIn> days, IEnumerable<(DateOnly Date, AiWeighInThere? There)> changes)
    {
        foreach (var (date, there) in changes)
        {
            var row = days.GetValueOrDefault(date);
            if (there is null)
            {
                db.WeighIns.Remove(row!);
                continue;
            }

            if (row is null)
            {
                row = new WeighIn { Id = Guid.NewGuid(), UserId = userId, LocalDate = date };
                db.WeighIns.Add(row);
            }

            (row.Kg, row.UpdatedAt) = (there.Kg, there.At);
        }
    }

    private static async Task<Found?> FindAsync(AppDbContext db, AiPerson person, AiCaller caller, string weighIn, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(weighIn, out var id))
        {
            return null;
        }

        var kept = await Of(db, caller).OrderByDescending(row => row.Number).ToListAsync(cancellationToken);
        if (kept.Find(row => row.Id == id) is not { } found)
        {
            return null;
        }

        var log = await db.WeighIns.AsNoTracking()
            .Where(row => row.UserId == person.UserId)
            .ToDictionaryAsync(row => row.LocalDate, row => new AiWeighInThere(row.Kg, row.UpdatedAt), cancellationToken);
        return new Found(found, kept, log, person.Today, caller.MaySee(AiRights.Food));
    }

    private static IQueryable<AiWeighIn> Of(AppDbContext db, AiCaller caller) =>
        db.AiWeighIns.Where(row => row.UserId == caller.UserId && row.ConnectionId == caller.ConnectionId);

    private static async Task<AiWeighInAnswer> AnswerAsync(
        AppDbContext db, AiPerson person, AiCaller caller, Found found, string? openAt, CancellationToken cancellationToken)
    {
        var row = found.Row;
        caller.LookedAt(row.LocalDate, row.LocalDate);
        var unit = UnitOf(person);
        var shown = new AiWeighInShown(row.Id, row.LocalDate, row.Kg, TakesThePlace: found.TakesThePlace ? true : null);
        var answer = person.Sign(new AiWeighInAnswer(found.State, Says(found, unit), Asks(found, unit), found.CanUndo, shown, OpenAt: openAt));
        if (!found.SeesWeight)
        {
            return answer with { LeftOut = ["food", "weight"] };
        }

        var (without, with) = Logs(found);
        var before = TrendWeight.Compute(without, person.Today);
        var after = TrendWeight.Compute(with, person.Today);
        var startsOver = after.FreshStart?.Date == row.LocalDate;
        var expected = await ExpectedWeight.ReadAsync(db, person.UserId, row.LocalDate, with, cancellationToken);
        return answer with
        {
            WeighIn = shown with
            {
                LastBefore = with.LastOrDefault(day => day.Date < row.LocalDate) is { Kg: > 0 } last ? new AiReading(last.Date, last.Kg) : null,
                TrendBefore = startsOver ? null : TrendOf(before),
                TrendWithIt = TrendOf(after),
                TrendStartsOver = startsOver ? true : null,
                ExpectedKg = expected is null ? null : decimal.Round(expected.ExpectedKg, 2, MidpointRounding.AwayFromZero),
            },
            Graph = caller.Yes is not AiYes.InWords && !startsOver ? WeightChart.Points(after, WeightChart.Days) : null,
        };
    }

    private static AiTrend? TrendOf(TrendSeries trend) => trend is { TrendKg: { } kg, BandKg: { } band } ? new AiTrend(trend.AsOf, kg, band) : null;

    /// <summary>The person's weigh-ins without this one and with it, oldest first.</summary>
    private static (List<(DateOnly Date, decimal Kg)> Without, List<(DateOnly Date, decimal Kg)> With) Logs(Found found)
    {
        var day = found.Row.LocalDate;
        var (without, with) = (found.State, found.Back.Count) switch
        {
            (AiWeighInStates.Draft or AiWeighInStates.Late, _) => (found.Log, WithIt(found)),
            (_, > 0) => (With(found.Log, found.Back.Select(change => (change.Date, change.Was))), found.Log),
            _ => (With(found.Log, [(day, null)]), With(found.Log, [(day, new AiWeighInThere(found.Row.Kg, default))])),
        };
        return (InOrder(without), InOrder(with));
    }

    private static IReadOnlyDictionary<DateOnly, AiWeighInThere> WithIt(Found found) => With(found.Log, found.ToMake(default).Select(change => (change.Date, change.Now)));

    private static List<(DateOnly Date, decimal Kg)> InOrder(IReadOnlyDictionary<DateOnly, AiWeighInThere> log) =>
        [.. log.OrderBy(day => day.Key).Select(day => (day.Key, day.Value.Kg))];

    private static IReadOnlyDictionary<DateOnly, AiWeighInThere> With(
        IReadOnlyDictionary<DateOnly, AiWeighInThere> log, IEnumerable<(DateOnly Date, AiWeighInThere? There)> changes)
    {
        var copy = new Dictionary<DateOnly, AiWeighInThere>(log);
        foreach (var (date, there) in changes)
        {
            if (there is null)
            {
                copy.Remove(date);
            }
            else
            {
                copy[date] = there;
            }
        }

        return copy;
    }

    /// <summary>What the person agrees to before a weigh-in goes in their log, or out of it again. Null when that can't be done now.</summary>
    public static string? Question(AiWeighInAnswer now, bool undo)
    {
        if (now.WeighIn is not { } shown || (undo ? !now.CanUndo : now.State != AiWeighInStates.Draft))
        {
            return null;
        }

        var weighIn = $"{WeightUnits.Text(shown.Kg, now.ShowWeightsIn ?? Units.Kilograms)} for {AiDays.Name(shown.Date, now.Today)}";
        return undo ? AiQuestion.Undo(weighIn, now.Says) : string.Join(" ", new[] { $"Log {weighIn}?", now.Says, now.Asks }.OfType<string>());
    }

    /// <summary>An AI that can't see the weight is given the same for every number, or trying a few would tell it the trend.</summary>
    private static string? Asks(Found found, string unit) => found switch
    {
        { State: not AiWeighInStates.Draft } => null,
        { SeesWeight: false } => "Is that number right?",
        _ => WeighInRules.Doubt(InOrder(WithIt(found)), found.Row.LocalDate, found.Row.Kg, found.There is not null) is { } doubt
            ? $"{WeightUnits.Text(Math.Abs(doubt.OffKg), unit)} {(doubt.OffKg < 0 ? "under" : "over")} your trend. Is that right?"
            : null,
    };

    private static string? Says(Found found, string unit)
    {
        var stands = Standing(found, unit);
        return found is { State: AiWeighInStates.Draft or AiWeighInStates.Logged, StaysOn: { } day }
            ? $"{stands} {WeightUnits.Text(found.Log[day].Kg, unit)} is in your log {On(day, found.Today)} too. If that's wrong, take it out in Gym Bro.".TrimStart()
            : stands;
    }

    private static string? Standing(Found found, string unit)
    {
        var there = found.There is { } now ? found.SeesWeight ? $"{WeightUnits.Text(now.Kg, unit)}, already there" : "the one already there" : null;
        return found.State switch
        {
            AiWeighInStates.Logged when !found.CanUndo => found.Back.Count == 0
                ? "It's in your log already, so there's nothing to do."
                : "In your log. It's your only weigh-in, so it stays.",
            AiWeighInStates.Logged when found.Back.Count > 1 => "In your log. Undo puts it back as it was.",
            AiWeighInStates.Logged when found.Back[0].Was is { } was => found.SeesWeight
                ? $"In your log. Undo brings {WeightUnits.Text(was.Kg, unit)} back."
                : "In your log. Undo brings back the one before it.",
            AiWeighInStates.Logged => "In your log. Undo takes it out again.",
            AiWeighInStates.Replaced => "A later one took its place.",
            AiWeighInStates.Changed => "That day's weigh-in was changed since, so change it in Gym Bro.",
            AiWeighInStates.Older => "There's a newer one further down.",
            AiWeighInStates.Late => "That day is too long ago to log now.",
            _ when found.MovesFrom is { } from => $"Moves it here from {AiDays.Name(from.LocalDate, found.Today)}{(there is null ? "" : $", in the place of {there}")}.",
            _ when there is not null => $"Takes the place of {there} {On(found.Row.LocalDate, found.Today)}.",
            _ when found.Row.LoggedAt is not null => "You took it out in Gym Bro. You can log it again here.",
            _ when found.Row.Said is { } said => $"You said {said}.",
            _ => null,
        };
    }

    private static string Undone(Found found, string unit) => found.Back switch
    {
        { Count: > 1 } => "Put back as it was.",
        [{ Was: { } was }] => found.SeesWeight ? $"{WeightUnits.Text(was.Kg, unit)} is back." : "The one before it is back.",
        _ => "Taken out of your log again.",
    };

    private static string On(DateOnly date, DateOnly today) => today.DayNumber - date.DayNumber > 1 ? $"on {AiDays.Name(date, today)}" : AiDays.Name(date, today);

    private static string UnitOf(AiPerson person) => person.ShowWeightsIn ?? Units.Kilograms;

    private static IReadOnlyList<AiWeighInChange> ChangesOf(AiWeighIn row) =>
        row.Changes is null ? [] : JsonSerializer.Deserialize<IReadOnlyList<AiWeighInChange>>(row.Changes, AiServer.Json)!;

    /// <summary>The database keeps microseconds, and a time is compared with what it kept.</summary>
    private static DateTimeOffset AsStored(DateTimeOffset time) => time.AddTicks(-(time.Ticks % TimeSpan.TicksPerMicrosecond));
}
