using System.Globalization;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>How a meal put together by talking stands.</summary>
public static class AiMealStates
{
    /// <summary>It can be logged.</summary>
    public const string Draft = "draft";

    public const string Logged = "logged";

    /// <summary>It was logged, and a correction of it is in the log in its place.</summary>
    public const string Replaced = "replaced";

    /// <summary>It was logged, and part of it was changed or taken out in the app since.</summary>
    public const string Changed = "changed";

    /// <summary>It isn't logged and can't be: there is a newer one.</summary>
    public const string Older = "older";

    /// <summary>It isn't logged and can't be: a food in it was changed in the app since. Made again, it can.</summary>
    public const string Stale = "stale";

    /// <summary>It isn't logged and can't be: what it would take the place of was changed in the app since. Only the person can change that now.</summary>
    public const string Blocked = "blocked";
}

/// <summary>What the AI says was eaten. What's left out of a correction is as in the meal it corrects.</summary>
public sealed record AiMealAsk(IReadOnlyList<AiMealFoodAsk> Foods, string? Name, string? Date, string? Time, string? InsteadOf);

/// <param name="State">One of <see cref="AiMealStates"/>.</param>
/// <param name="Says">What became of it, in words for the person. Null for one that's simply ready to log.</param>
/// <param name="Meal">Null for one that isn't kept any more.</param>
public sealed record AiMealAnswer(
    string State,
    string? Says,
    bool CanUndo,
    AiMealShown? Meal,
    IReadOnlyList<string>? WorthKnowing = null,
    string? ToUseIt = null,
    string? OpenAt = null) : AiAnswer;

/// <summary>A meal with what it adds up to, exactly as Gym Bro adds it up: rounded numbers would end up one off.</summary>
/// <param name="DayWithIt">What's logged that day with this meal in it, whether it's logged yet or not.</param>
/// <param name="TakesThePlace">Logging it takes out the meal it corrects.</param>
public sealed record AiMealShown(
    Guid Id,
    string Name,
    DateOnly Date,
    string Time,
    IReadOnlyList<AiMealFood> Foods,
    AiMealSum Total,
    AiMealSum DayWithIt,
    AiTarget? DayTarget,
    bool? TakesThePlace);

public sealed record AiMealSum(decimal Kcal, decimal ProteinG, decimal CarbsG, decimal FatG);

/// <summary>An entry of a logged meal. With another revision now, it was changed since.</summary>
public sealed record AiMealEntry(Guid Id, long Revision);

/// <summary>
/// Logging a meal by talking (README → Connected AIs): put it together, log it, and take it back. A correction is a new
/// version of the same meal, and takes its place in the log, so nothing counts twice. Every step can be asked for
/// twice: the second time changes nothing.
/// </summary>
public static class AiMeals
{
    private const string Correct = "When they correct it or add to it, before or after logging, prepare the whole meal again with this `id` as `insteadOf`.";

    private const string LogOnCard = $"Nothing is logged yet. The person logs it with the button on the card, and can change the amounts there. You can't log it, so don't say you did. {Correct} If they see no card, they log it in Gym Bro.";

    private const string LogWhenAsked = $"Nothing is logged yet, so say so. Tell them each food with its amount, which amounts are guessed, and the calories. Ask whether to log it, and call log_meal with this `id` only after they say yes. {Correct}";

    private const string LogInApp = $"Nothing is logged yet, so say so. Tell them each food with its amount, which amounts are guessed, and the calories. Then call ask_to_log_meal with this `id`: their app asks them whether to log it, so don't ask that yourself. It's logged only once they agree there. {Correct}";

    private static readonly AiMealAnswer NotKept = new(AiMealStates.Older, "This one isn't kept any more. If you logged it, it's in Gym Bro.", CanUndo: false, Meal: null);

    private enum InLog
    {
        No,
        AsLogged,
        ChangedSince,
    }

    /// <summary>A version of a meal, among the others of that meal.</summary>
    /// <param name="Newest">No version came after it.</param>
    /// <param name="Last">The version that was logged last. The ones logged before it were taken out for it.</param>
    /// <param name="Before">The version <paramref name="Last"/> took the place of.</param>
    /// <param name="Entries">The entries of those two that are still there, taken out of the log or not.</param>
    private sealed record Version(AiMeal Row, bool Newest, AiMeal? Last, AiMeal? Before, IReadOnlyDictionary<Guid, LogEntry> Entries)
    {
        public InLog LastInLog { get; } = Stands(Last, Entries);

        public string State => this switch
        {
            { Row.LoggedAt: not null } when Row != Last => AiMealStates.Replaced,
            { LastInLog: InLog.AsLogged } when Row == Last => AiMealStates.Logged,
            { LastInLog: InLog.ChangedSince } when Row == Last => AiMealStates.Changed,
            { Newest: false } => AiMealStates.Older,
            { LastInLog: InLog.ChangedSince } => AiMealStates.Blocked,
            _ => AiMealStates.Draft,
        };

        /// <summary>What Undo of the last one puts back: the entries taken out for it, unless they were touched since.</summary>
        public IReadOnlyList<LogEntry> Back { get; } = [.. EntriesOf(Before)
            .Where(entry => Entries.GetValueOrDefault(entry.Id)?.Revision == entry.Revision)
            .Select(entry => Entries[entry.Id])];

        public bool TakesThePlace => State == AiMealStates.Draft && LastInLog == InLog.AsLogged;

        public string? Says => State switch
        {
            AiMealStates.Logged => Back.Count == 0 ? "In your log. Undo takes it out again." : "In your log. Undo puts back the one before it.",
            AiMealStates.Changed => "You changed it in Gym Bro since, so undo it there.",
            AiMealStates.Replaced => "You corrected this one further down.",
            AiMealStates.Older => "There's a newer one further down.",
            AiMealStates.Blocked => "You changed what you logged in Gym Bro since, so change the rest of it there.",
            _ when TakesThePlace => "Takes the place of what you logged.",
            _ when Row.LoggedAt is not null => "You took it out in Gym Bro. You can log it again here.",
            _ => null,
        };

        private static InLog Stands(AiMeal? meal, IReadOnlyDictionary<Guid, LogEntry> entries)
        {
            var kept = EntriesOf(meal);
            var there = kept.Where(entry => entries.GetValueOrDefault(entry.Id) is { DeletedAt: null }).ToList();
            return there.Count == 0 ? InLog.No
                : there.Count == kept.Count && there.All(entry => entries[entry.Id].Revision == entry.Revision) ? InLog.AsLogged
                : InLog.ChangedSince;
        }
    }

    public static async Task<AiMealAnswer> PrepareAsync(
        AppDbContext db, AiPerson person, AiCaller caller, AiMealAsk ask, TimeProvider clock, string? logPage, CancellationToken cancellationToken)
    {
        if (ask.Foods.Count is 0 or > AiLimits.FoodsInMeal)
        {
            throw new McpException($"Give from 1 to {AiLimits.FoodsInMeal} `foods`, all that's in the meal.");
        }

        var zone = await ZoneAsync(db, person, cancellationToken);
        var log = await LogWindow.OpenAsync(person.UserId, zone, db, clock, cancellationToken);
        if (log.Error is not null)
        {
            throw new McpException(log.Error);
        }

        var corrected = ask.InsteadOf is null ? null : await ToCorrectAsync(db, caller, ask.InsteadOf, cancellationToken);
        var (date, time) = When(ask, corrected, log, clock);
        var lines = await LinesAsync(db, person, ask.Foods, corrected, new EntryPlace(person.UserId, date, time, zone, ""), cancellationToken);
        var id = Guid.NewGuid();
        db.AiMeals.Add(new AiMeal
        {
            Id = id,
            ConnectionId = caller.ConnectionId,
            UserId = caller.UserId,
            MealId = corrected?.MealId ?? id,
            Name = NameOf(ask, corrected),
            LocalDate = date,
            Time = time,
            Foods = Json(lines),
        });
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(row => row.LoggedAt == null)
            .OrderByDescending(row => row.Number)
            .Skip(AiLimits.DraftsKept)
            .ExecuteDeleteAsync(cancellationToken);
        var made = (await FindAsync(db, caller, id, cancellationToken))!;
        return await AnswerAsync(db, person, caller, made, logPage, cancellationToken) with
        {
            WorthKnowing = await db.DayStatuses.AnyAsync(day => day.UserId == person.UserId && day.LocalDate == date && day.Fasting, cancellationToken)
                ? ["They marked that day as fasting in Gym Bro."]
                : null,
            ToUseIt = caller.ByYes(LogWhenAsked, LogOnCard, LogInApp),
        };
    }

    public static async Task<AiMealAnswer> LookAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string meal, string? logPage, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        if (await FindAsync(db, caller, meal, cancellationToken) is not { } found)
        {
            return person.Sign(NotKept);
        }

        if (found.State != AiMealStates.Draft)
        {
            return await AnswerAsync(db, person, caller, found, logPage, cancellationToken);
        }

        try
        {
            var (lines, _) = await WorkOutAsync(db, person, found.Row, LinesOf(found.Row), cancellationToken);
            return await AnswerAsync(db, person, caller, found, logPage, cancellationToken, lines);
        }
        catch (McpException)
        {
            return await StaleAsync(db, person, caller, found, logPage, cancellationToken);
        }
    }

    /// <param name="amounts">What the person made of each food's amount on the card, in the meal's order. 0 leaves it out.</param>
    public static async Task<AiMealAnswer> LogAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string meal, IReadOnlyList<decimal>? amounts, TimeProvider clock, string? logPage, CancellationToken cancellationToken)
    {
        await using var hold = await AiHold.BeginAsync(db, person.UserId, cancellationToken);
        var found = await FindAsync(db, caller, meal, cancellationToken);
        if (found is not { State: AiMealStates.Draft })
        {
            caller.ChangedNothing();
            return found is null ? person.Sign(NotKept) : await AnswerAsync(db, person, caller, found, logPage, cancellationToken);
        }

        var row = found.Row;
        var lines = Changed(LinesOf(row), amounts);
        if (lines.All(line => line.Shown.LeftOut == true))
        {
            throw new McpException("Every food is left out, so there's nothing to log.");
        }

        IReadOnlyList<LogEntry> made;
        try
        {
            (lines, made) = await WorkOutAsync(db, person, row, lines, cancellationToken);
        }
        catch (AiFoodGone)
        {
            caller.ChangedNothing();
            return await StaleAsync(db, person, caller, found, logPage, cancellationToken);
        }

        var at = clock.GetUtcNow();
        var replaced = found.TakesThePlace ? found.Last : null;
        foreach (var entry in EntriesOf(replaced))
        {
            found.Entries[entry.Id].DeletedAt = at;
        }

        db.LogEntries.AddRange(made);
        // The database gives each entry its revision as it's written.
        await db.SaveChangesAsync(cancellationToken);
        if (replaced is not null)
        {
            replaced.Entries = Json(EntriesOf(replaced).Select(entry => Now(found.Entries[entry.Id])));
        }
        else if (found.Before is { } earlier)
        {
            // They took the meal out in the app, so an earlier version of it doesn't come back with Undo.
            earlier.Entries = null;
        }

        row.Foods = Json(lines);
        row.Entries = Json(made.Select(Now));
        row.LoggedAt = at;
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(item => item.LoggedAt != null)
            .OrderByDescending(item => item.LoggedAt)
            .Skip(AiLimits.LoggedKept)
            .ExecuteDeleteAsync(cancellationToken);
        var answer = await AnswerAsync(db, person, caller, (await FindAsync(db, caller, row.Id, cancellationToken))!, logPage, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return answer;
    }

    public static async Task<AiMealAnswer> UndoAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string meal, TimeProvider clock, string? logPage, CancellationToken cancellationToken)
    {
        await using var hold = await AiHold.BeginAsync(db, person.UserId, cancellationToken);
        var found = await FindAsync(db, caller, meal, cancellationToken);
        if (found is not { State: AiMealStates.Logged })
        {
            caller.ChangedNothing();
            return found is null ? person.Sign(NotKept) : await AnswerAsync(db, person, caller, found, logPage, cancellationToken);
        }

        var row = found.Row;
        foreach (var entry in EntriesOf(row))
        {
            found.Entries[entry.Id].DeletedAt = clock.GetUtcNow();
        }

        foreach (var entry in found.Back)
        {
            entry.DeletedAt = null;
        }

        await db.SaveChangesAsync(cancellationToken);
        if (found.Back.Count > 0)
        {
            found.Before!.Entries = Json(found.Back.Select(Now));
        }

        (row.Entries, row.LoggedAt) = (null, null);
        await db.SaveChangesAsync(cancellationToken);
        var answer = await AnswerAsync(db, person, caller, (await FindAsync(db, caller, row.Id, cancellationToken))!, logPage, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        var done = found.Back.Count > 0 ? "Taken out. What you logged before it is back." : "Taken out of your log again.";
        return answer with { Says = answer.State == AiMealStates.Older ? $"{done} {answer.Says}" : done };
    }

    /// <summary>A meal's foods as they'd be logged now, with their entries. They can have been changed in Gym Bro since it was put together.</summary>
    private static async Task<(IReadOnlyList<AiMealLine> Lines, IReadOnlyList<LogEntry> Entries)> WorkOutAsync(
        AppDbContext db, AiPerson person, AiMeal row, IReadOnlyList<AiMealLine> lines, CancellationToken cancellationToken)
    {
        var place = new EntryPlace(person.UserId, row.LocalDate, row.Time, await ZoneAsync(db, person, cancellationToken), "");
        var made = await AiMealFoods.MakeAsync(db, [.. lines.Where(line => line.Shown.LeftOut != true).Select(line => line.Asked)], place, cancellationToken);
        var now = new Queue<AiMealLine>(made.Select(item => item.Line));
        return ([.. lines.Select(line => line.Shown.LeftOut == true ? line : now.Dequeue())], [.. made.Select(item => item.Entry)]);
    }

    private static async Task<AiMealAnswer> StaleAsync(
        AppDbContext db, AiPerson person, AiCaller caller, Version found, string? logPage, CancellationToken cancellationToken) =>
        await AnswerAsync(db, person, caller, found, logPage, cancellationToken) with
        {
            State = AiMealStates.Stale,
            Says = "A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again.",
        };

    private static async Task<string> ZoneAsync(AppDbContext db, AiPerson person, CancellationToken cancellationToken) =>
        await db.Profiles.AsNoTracking().Where(row => row.UserId == person.UserId).Select(row => row.TimeZone).FirstOrDefaultAsync(cancellationToken)
        ?? throw new McpException(LogEntryRules.NeedProfile);

    private static async Task<AiMeal> ToCorrectAsync(AppDbContext db, AiCaller caller, string insteadOf, CancellationToken cancellationToken)
    {
        var found = await FindAsync(db, caller, insteadOf, cancellationToken)
            ?? throw new McpException("The meal in `insteadOf` isn't one from prepare_meal, or isn't kept any more. If it's in their log, they change it in Gym Bro. If it isn't, prepare it without `insteadOf`.");
        return found.LastInLog == InLog.ChangedSince
            ? throw new McpException("They changed that meal in Gym Bro since they logged it, so it can't be replaced from here. They change the rest of it there.")
            : found.Row;
    }

    private static (DateOnly Date, TimeOnly Time) When(AiMealAsk ask, AiMeal? corrected, LogWindow.Opened log, TimeProvider clock)
    {
        var date = AiDays.Date(ask.Date, "date") ?? corrected?.LocalDate ?? log.ClientToday;
        if (LogEntryRules.RejectLogDate(date, log.SetupDate, log.ClientToday) is { } wrong)
        {
            throw new McpException(wrong);
        }

        if (!string.IsNullOrWhiteSpace(ask.Time))
        {
            return LogEntryRules.TryTime(ask.Time, out var time) ? (date, time) : throw new McpException(LogEntryRules.BadTime);
        }

        return corrected is not null ? (date, corrected.Time)
            : date == log.ClientToday ? (date, LogEntryRules.NowIn(log.Zone, clock))
            : throw new McpException("Say about when they have it on that day, in `time`.");
    }

    private static string NameOf(AiMealAsk ask, AiMeal? corrected)
    {
        var name = LogEntryRules.Collapse(ask.Name);
        return name.Length switch
        {
            0 => corrected?.Name ?? "Meal",
            > AiMeal.NameMax => throw new McpException("Use a shorter `name` for the meal, like Lunch."),
            _ => name,
        };
    }

    /// <summary>The foods worked out. One that's only named in a correction is as it was in the meal it corrects.</summary>
    private static async Task<IReadOnlyList<AiMealLine>> LinesAsync(
        AppDbContext db, AiPerson person, IReadOnlyList<AiMealFoodAsk> asks, AiMeal? corrected, EntryPlace place, CancellationToken cancellationToken)
    {
        var old = corrected is null ? [] : LinesOf(corrected).ToList();
        var same = asks.Select(ask =>
        {
            var line = ask.OnlyNamed ? old.Find(line => line.Asked.Id == ask.Id && (ask.Id is not null || string.Equals(line.Asked.Name, ask.Name?.Trim(), StringComparison.OrdinalIgnoreCase))) : null;
            return line is not null && old.Remove(line) ? line : null;
        }).ToList();
        var made = await AiMealFoods.MakeAsync(db, [.. asks.Zip(same, (ask, line) => line?.Asked ?? ask)], place, cancellationToken);
        return [.. made.Zip(same, (item, line) => line?.Shown.LeftOut == true ? item.Line with { Shown = item.Line.Shown with { LeftOut = true } } : item.Line)];
    }

    private static IReadOnlyList<AiMealLine> Changed(IReadOnlyList<AiMealLine> lines, IReadOnlyList<decimal>? amounts)
    {
        if (amounts is null)
        {
            return lines;
        }

        if (amounts.Count != lines.Count)
        {
            throw new McpException($"Give one amount for each of the meal's {lines.Count} foods, in its order.");
        }

        return [.. lines.Zip(amounts, (line, amount) => line with
        {
            Asked = amount == 0 || amount == line.Asked.Amount ? line.Asked : line.Asked.In(amount),
            Shown = line.Shown with { LeftOut = amount == 0 ? true : null },
        })];
    }

    /// <param name="lines">Its foods as they are now, when that's not how they're kept.</param>
    private static async Task<AiMealAnswer> AnswerAsync(
        AppDbContext db, AiPerson person, AiCaller caller, Version found, string? logPage, CancellationToken cancellationToken, IReadOnlyList<AiMealLine>? lines = null)
    {
        var row = found.Row;
        caller.LookedAt(row.LocalDate, row.LocalDate);
        var foods = (lines ?? LinesOf(row)).Select(line => line.Shown).ToList();
        var total = Sum(foods.Where(food => food.LeftOut != true).Select(food => new AiMealSum(food.Kcal, food.ProteinG, food.CarbsG, food.FatG)));
        var counts = found.State is AiMealStates.Logged or AiMealStates.Changed or AiMealStates.Replaced;
        var replaced = counts ? [] : EntriesOf(found.Last).Select(entry => entry.Id).ToArray();
        var day = await db.LogEntries.AsNoTracking()
            .Where(entry => entry.UserId == person.UserId && entry.LocalDate == row.LocalDate && entry.DeletedAt == null && !replaced.Contains(entry.Id))
            .Select(entry => new AiMealSum(entry.Kcal, entry.Protein, entry.Carbs, entry.Fat))
            .ToListAsync(cancellationToken);
        return person.Sign(new AiMealAnswer(
            found.State,
            await TwiceAsync(db, found, foods, cancellationToken) is { } twice ? $"{found.Says} {twice}".TrimStart() : found.Says,
            CanUndo: found.State == AiMealStates.Logged,
            new AiMealShown(
                row.Id,
                row.Name,
                row.LocalDate,
                $"{row.Time:HH:mm}",
                foods,
                total,
                Sum(counts ? day : day.Append(total)),
                await AiFood.TargetAsync(db, person.UserId, row.LocalDate, cancellationToken),
                found.TakesThePlace ? true : null),
            OpenAt: logPage is null ? null : $"{logPage}/{row.LocalDate:yyyy-MM-dd}"));
    }

    /// <summary>What the person agrees to before a meal goes in their log, or out of it again. Null when that can't be done now.</summary>
    public static string? Question(AiMealAnswer now, bool undo)
    {
        if (now.Meal is not { } meal || (undo ? !now.CanUndo : now.State != AiMealStates.Draft))
        {
            return null;
        }

        var name = $"{meal.Name} for {AiDays.Name(meal.Date, now.Today)} at {meal.Time}";
        if (undo)
        {
            return AiQuestion.Undo(name, now.Says);
        }

        var foods = string.Join("; ", meal.Foods.Where(food => food.LeftOut != true).Select(food => food.InWords(now.ShowFoodIn)));
        var question = string.Create(CultureInfo.InvariantCulture, $"Log {name}? {foods}. {meal.Total.Kcal:0} kcal and {meal.Total.ProteinG:0} g protein.");
        return now.Says is { } says ? $"{question} {says}" : question;
    }

    private static AiMealSum Sum(IEnumerable<AiMealSum> each)
    {
        var all = each.Aggregate((a, b) => new AiMealSum(a.Kcal + b.Kcal, a.ProteinG + b.ProteinG, a.CarbsG + b.CarbsG, a.FatG + b.FatG));
        return new AiMealSum(AiFood.Bare(all.Kcal), AiFood.Bare(all.ProteinG), AiFood.Bare(all.CarbsG), AiFood.Bare(all.FatG));
    }

    /// <summary>
    /// What to know when a food in it is in the log at about that time besides this meal, such as from another card for
    /// the same one (#622). Null when none is. Having something twice is fine, so it never stops a meal.
    /// </summary>
    private static async Task<string?> TwiceAsync(AppDbContext db, Version found, IReadOnlyList<AiMealFood> foods, CancellationToken cancellationToken)
    {
        if (found.State is not (AiMealStates.Draft or AiMealStates.Logged))
        {
            return null;
        }

        var row = found.Row;
        // Its own, or those it takes the place of.
        var own = EntriesOf(found.Last).Select(entry => entry.Id).ToArray();
        var names = foods.Where(food => food.LeftOut != true).Select(food => food.Name).Distinct().ToArray();
        var at = LogEntryRules.LocalTimestamp(row.LocalDate, row.Time);
        var (from, to) = (at.AddMinutes(-AiLimits.SameMealMinutes), at.AddMinutes(AiLimits.SameMealMinutes));
        var logged = await db.LogEntries.AsNoTracking()
            .Where(entry => entry.UserId == row.UserId && entry.LocalDate == row.LocalDate && entry.DeletedAt == null && !own.Contains(entry.Id))
            .Where(entry => names.Contains(entry.Name) && entry.LoggedAt >= from && entry.LoggedAt <= to)
            .Select(entry => new { entry.Name, entry.LoggedAt })
            .ToListAsync(cancellationToken);
        if (logged.Count == 0)
        {
            return null;
        }

        // Each food's nearest one: an earlier coffee isn't the one they'd log twice.
        var near = logged.GroupBy(entry => entry.Name)
            .Select(same => same.MinBy(entry => (entry.LoggedAt - at).Duration())!)
            .OrderBy(entry => Array.IndexOf(names, entry.Name))
            .ToList();
        var times = near.Select(entry => $"{entry.LoggedAt:HH:mm}").Distinct().ToList();
        var there = $"{Named([.. near.Select(entry => entry.Name)])} {(times.Count == 1 ? $"at {times[0]}" : "around that time")}";
        var (whole, them) = (near.Count == names.Length, near.Count == 1 ? "it" : "them");
        return found.State == AiMealStates.Draft
            ? $"Your log already has {there}. {(whole ? "Log this only if you had it twice." : $"Leave {them} out if you had {them} once.")}"
            : $"Your log has {there} too, so {(whole ? "undo this if you had it once." : $"take {(near.Count == 1 ? "one" : "those")} out in Gym Bro if you had {them} once.")}";
    }

    /// <summary>Foods as a card's sentence has room for them: each by name, else the first and how many more.</summary>
    private static string Named(IReadOnlyList<string> names)
    {
        if (AiPlanDrafts.And(names) is { Length: <= AiLimits.NamesInSentence } all)
        {
            return all;
        }

        var more = names.Count == 1 ? "" : $" and {names.Count - 1} more";
        var room = AiLimits.NamesInSentence - more.Length;
        return (names[0].Length <= room ? names[0] : $"{string.Concat(names[0].EnumerateRunes().Take(room - 1)).TrimEnd()}…") + more;
    }

    /// <summary>A connection's own meals. One AI can't see or log what another put together.</summary>
    private static IQueryable<AiMeal> Of(AppDbContext db, AiCaller caller) =>
        db.AiMeals.Where(row => row.UserId == caller.UserId && row.ConnectionId == caller.ConnectionId);

    private static async Task<Version?> FindAsync(AppDbContext db, AiCaller caller, string meal, CancellationToken cancellationToken) =>
        Guid.TryParse(meal, out var id) ? await FindAsync(db, caller, id, cancellationToken) : null;

    private static async Task<Version?> FindAsync(AppDbContext db, AiCaller caller, Guid id, CancellationToken cancellationToken)
    {
        var versions = await Of(db, caller)
            .Where(row => Of(db, caller).Any(one => one.Id == id && one.MealId == row.MealId))
            .OrderBy(row => row.Number)
            .ToListAsync(cancellationToken);
        if (versions.Find(row => row.Id == id) is not { } found)
        {
            return null;
        }

        var logged = versions.Where(row => row.LoggedAt is not null).TakeLast(2).ToList();
        var (last, before) = (logged.LastOrDefault(), logged.Count > 1 ? logged[0] : null);
        var ids = EntriesOf(last).Concat(EntriesOf(before)).Select(entry => entry.Id).ToArray();
        // A tap waits for an edit the app is saving, so it can't take out what was just changed.
        var rows = db.Database.CurrentTransaction is null ? db.LogEntries : db.LogEntries.FromSql($"SELECT * FROM log_entries WHERE user_id = {caller.UserId} AND id = ANY({ids}) ORDER BY id FOR UPDATE");
        var entries = await rows.Where(entry => entry.UserId == caller.UserId && ids.Contains(entry.Id)).ToDictionaryAsync(entry => entry.Id, cancellationToken);
        return new Version(found, found == versions[^1], last, before, entries);
    }

    private static AiMealEntry Now(LogEntry entry) => new(entry.Id, entry.Revision);

    private static IReadOnlyList<AiMealLine> LinesOf(AiMeal row) => JsonSerializer.Deserialize<AiMealLine[]>(row.Foods, AiServer.Json)!;

    private static IReadOnlyList<AiMealEntry> EntriesOf(AiMeal? row) => row?.Entries is null ? [] : JsonSerializer.Deserialize<AiMealEntry[]>(row.Entries, AiServer.Json)!;

    private static string Json<T>(IEnumerable<T> items) => JsonSerializer.Serialize(items, AiServer.Json);
}
