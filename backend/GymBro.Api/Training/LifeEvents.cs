using System.Globalization;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>The kinds of life event. "sick" is Not 100% on screen. A race is one day (docs/training.md → Race day).</summary>
public static class LifeKinds
{
    public const string Away = "away";
    public const string Sick = "sick";
    public const string Sore = "sore";
    public const string Busy = "busy";
    public const string Race = "race";

    public static readonly IReadOnlyList<string> All = [Away, Sick, Sore, Busy, Race];

    /// <summary>What the person reads for a kind, in messages.</summary>
    public static string Label(string kind) => kind switch
    {
        Away => "Away",
        Sick => "Not 100%",
        Sore => "Sore or hurt",
        Race => "Race",
        _ => "Busy",
    };
}

/// <summary>How an event goes: each kind has two ways, but Sore or hurt has none, and a race's is its type (<see cref="RaceTypes"/>).</summary>
public static class LifeModes
{
    /// <summary>Away with no training: every plan waits.</summary>
    public const string None = "none";

    /// <summary>Away, training with what's there.</summary>
    public const string Kit = "kit";

    /// <summary>Not 100%, training lighter.</summary>
    public const string Lighter = "lighter";

    /// <summary>Not 100%, resting: every plan waits.</summary>
    public const string Rest = "rest";

    /// <summary>Busy with shorter workouts.</summary>
    public const string Short = "short";

    /// <summary>Busy with fewer days.</summary>
    public const string Fewer = "fewer";

    public static IReadOnlyList<string> For(string kind) => kind switch
    {
        LifeKinds.Away => [None, Kit],
        LifeKinds.Sick => [Lighter, Rest],
        LifeKinds.Busy => [Short, Fewer],
        LifeKinds.Race => RaceTypes.All,
        _ => [],
    };
}

/// <summary>Sore or hurt's answer on its last day.</summary>
public static class LifeAnswers
{
    public const string Yes = "yes";
    public const string More = "more";
    public const string Keep = "keep";

    public static readonly IReadOnlyList<string> All = [Yes, More, Keep];
}

/// <summary>
/// A life event as the app reads it. <see cref="PlanDays"/> is Busy with fewer days: each plan's days that week. A race
/// has its type in <see cref="Mode"/>, an optional <see cref="Name"/>, how it went in <see cref="Answer"/>
/// (<see cref="RaceResults"/>) and the time it took in <see cref="Seconds"/>.
/// </summary>
public sealed record LifeEntry(
    Guid Id,
    string Kind,
    DateOnly From,
    DateOnly To,
    string? Mode,
    IReadOnlyList<string> Equipment,
    int? Minutes,
    IReadOnlyList<string> Joints,
    IReadOnlyDictionary<Guid, int> PlanDays,
    string? Answer,
    string? Note,
    string? Name = null,
    int? Seconds = null)
{
    public static LifeEntry Of(LifeEvent row) => new(
        row.Id, row.Kind, row.FromDate, row.ToDate, row.Mode, row.Equipment, row.Minutes, row.Joints,
        LifeEvents.ParseDays(row.PlanDays), row.Answer, row.Note, row.Name, row.Seconds);

    /// <summary>The plans wait on its days: Away with no training, or Not 100% resting.</summary>
    public bool Waits => (Kind == LifeKinds.Away && Mode == LifeModes.None) || (Kind == LifeKinds.Sick && Mode == LifeModes.Rest);

    public bool Covers(DateOnly day) => From <= day && day <= To;
}

/// <summary>Sore or hurt once answered: its last day, the answer (null for a week more, asked again) and its joints.</summary>
public sealed record LifeAnswered(DateOnly To, string? Answer, IReadOnlyList<string> Joints);

/// <summary>A life event as the app sends it: every field, each time.</summary>
public sealed class LifeRequest
{
    public string? Kind { get; set; }

    public DateOnly? From { get; set; }

    public DateOnly? To { get; set; }

    public string? Mode { get; set; }

    public List<string>? Equipment { get; set; }

    public int? Minutes { get; set; }

    public List<string>? Joints { get; set; }

    /// <summary>Busy with fewer days: each running plan's days that week.</summary>
    public Dictionary<Guid, int>? PlanDays { get; set; }

    /// <summary>A race's name ("Berlin"), optional.</summary>
    public string? Name { get; set; }

    public string? Note { get; set; }
}

/// <summary>How a race went, as the app sends it: raced (with a time or not), didn't race, or null to take it back.</summary>
public sealed class RaceResultRequest
{
    public string? Result { get; set; }

    public int? Seconds { get; set; }
}

/// <summary>
/// Life happens (docs/training.md → Life events): Away, Not 100%, Sore or hurt and Busy sit above the plans, and every
/// running plan follows them. One of each kind at a time; different kinds stack. On days an event makes the plans
/// wait (<see cref="LifeEntry.Waits"/>) nothing counts as missed: weeks on plan, This week and the period reviews
/// count only the days you were there, and a break they explain isn't asked about.
/// </summary>
public static class LifeEvents
{
    public const string BadKind = "Pick away, sick, sore, busy or race.";
    public const string BadDates = "Give a first and a last day, the last on or after the first.";
    public const string BadMode = "Pick how it goes.";
    public const string NeedKit = "Pick what's there: at least one kind of kit.";
    public const string NeedJoints = "Pick at least one joint.";
    public const string BusyWeek = "Busy is one week: its days have to be inside the same week.";
    public const string BadPlanDays = "Fewer days: give each running plan from 1 day to one fewer than it has.";
    public const string BadAnswer = "Answer yes, more or keep.";
    public const string NotSore = "Only Sore or hurt is asked how it went.";
    public const string NotBegun = "It hasn't begun: change it or cancel it instead.";
    public const string OneDay = "A race is one day.";
    public const string NotRace = "Only a race has a time.";
    public const string BadResult = "Say raced or skipped, or nothing to take it back.";
    public const string NotRaceDay = "Log a race on its day or after.";

    public static string NameTooLong(RaceSettings settings) => $"Keep the name to {settings.NameMax} characters.";

    public static string BadSeconds(RaceSettings settings) =>
        $"A race time is {settings.MinSeconds / 60} minute to {settings.MaxSeconds / 3600} hours.";

    public static string TooLong(string kind, int days) => $"{LifeKinds.Label(kind)} runs {days} days at most.";

    public static string TooEarly(int days) => $"An event can start {days} days back at most.";

    public static string TooFar(int days) => $"An event can start {days} days ahead at most.";

    public static string BadMinutes(LifeSettings settings) => $"Minutes are {settings.MinMinutes} to {settings.MaxMinutes}.";

    public static string NoteTooLong(LifeSettings settings) => $"Keep the note to {settings.NoteMax} characters.";

    public static string Overlap(string kind) => $"You already have {LifeKinds.Label(kind)} on some of those days: change that one instead.";

    /// <summary>
    /// Checks what the app sends against <paramref name="today"/> and the running plans' days a week (for Busy with
    /// fewer days), or returns the first thing wrong. Fields a kind doesn't use are dropped.
    /// </summary>
    public static (LifeEntry? Entry, string? Error) Check(LifeRequest request, DateOnly today, IReadOnlyDictionary<Guid, int> planDays, LifeSettings settings, Guid? id = null)
    {
        var kind = request.Kind?.Trim();
        if (kind is null || !LifeKinds.All.Contains(kind))
        {
            return (null, BadKind);
        }

        if (request.From is not { } from || request.To is not { } to || to < from)
        {
            return (null, BadDates);
        }

        if (kind == LifeKinds.Race && to != from)
        {
            return (null, OneDay);
        }

        if (from < today.AddDays(-settings.PastDays))
        {
            return (null, TooEarly(settings.PastDays));
        }

        if (from > today.AddDays(settings.AheadDays))
        {
            return (null, TooFar(settings.AheadDays));
        }

        var max = settings.MaxDays.GetValueOrDefault(kind, settings.MaxDays.Values.Max());
        if (to.DayNumber - from.DayNumber + 1 > max)
        {
            return (null, TooLong(kind, max));
        }

        var modes = LifeModes.For(kind);
        var mode = modes.Count == 0 ? null : request.Mode?.Trim();
        if (modes.Count > 0 && (mode is null || !modes.Contains(mode)))
        {
            return (null, BadMode);
        }

        IReadOnlyList<string> equipment = [];
        int? minutes = null;
        IReadOnlyList<string> joints = [];
        IReadOnlyDictionary<Guid, int> days = new Dictionary<Guid, int>();
        if (mode is LifeModes.Kit)
        {
            equipment = [.. (request.Equipment ?? []).Select(item => item.Trim()).Distinct()];
            if (equipment.Count == 0 || equipment.Any(item => !EquipmentPresets.Holds.ContainsKey(item)))
            {
                return (null, NeedKit);
            }
        }

        if (mode is LifeModes.Kit or LifeModes.Short)
        {
            if (request.Minutes is not { } given || given < settings.MinMinutes || given > settings.MaxMinutes)
            {
                return (null, BadMinutes(settings));
            }

            minutes = given;
        }

        if (kind == LifeKinds.Sore)
        {
            joints = [.. Joints.All.Where(joint => request.Joints?.Contains(joint) == true)];
            if (joints.Count == 0)
            {
                return (null, NeedJoints);
            }
        }

        if (kind == LifeKinds.Busy && TrainingNumbers.Current.WeekStart(from) != TrainingNumbers.Current.WeekStart(to))
        {
            return (null, BusyWeek);
        }

        if (mode is LifeModes.Fewer)
        {
            // Every running plan with more than one day says how many it keeps; nothing else is taken.
            var asked = request.PlanDays ?? [];
            var fewer = planDays.Where(plan => plan.Value > 1).ToList();
            if (fewer.Count == 0 || asked.Keys.Any(plan => !planDays.ContainsKey(plan))
                || fewer.Any(plan => !asked.TryGetValue(plan.Key, out var keep) || keep < 1 || keep >= plan.Value))
            {
                return (null, BadPlanDays);
            }

            days = fewer.ToDictionary(plan => plan.Key, plan => asked[plan.Key]);
        }

        string? name = null;
        if (kind == LifeKinds.Race)
        {
            var race = TrainingNumbers.Current.Race;
            name = string.IsNullOrWhiteSpace(request.Name) ? null : request.Name.Trim();
            if (name is not null && name.Length > race.NameMax)
            {
                return (null, NameTooLong(race));
            }
        }

        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note is not null && note.Length > settings.NoteMax)
        {
            return (null, NoteTooLong(settings));
        }

        return (new LifeEntry(id ?? Guid.NewGuid(), kind, from, to, mode, equipment, minutes, joints, days, null, note, name), null);
    }

    /// <summary>One of each kind at a time: true when <paramref name="entry"/> shares a day with another of its kind.</summary>
    public static bool Overlaps(LifeEntry entry, IEnumerable<LifeEntry> others) =>
        others.Any(other => other.Id != entry.Id && other.Kind == entry.Kind && other.From <= entry.To && entry.From <= other.To);

    /// <summary>
    /// Ending it today (End, I'm back, I'm better): its last day becomes yesterday. One that hasn't begun, or began
    /// today, goes (null): Cancel, or nothing happened. One already over stays as it is.
    /// </summary>
    public static DateOnly? EndedTo(LifeEntry entry, DateOnly today)
    {
        if (entry.To < today)
        {
            return entry.To;
        }

        var yesterday = today.AddDays(-1);
        return yesterday < entry.From ? null : yesterday;
    }

    /// <summary>
    /// Sore or hurt's answer (docs/training.md → Life events). Yes and Go easy for good end it yesterday at the latest,
    /// so today is back to normal, but never before it began. A week more runs <see cref="LifeSettings.MoreDays"/>
    /// past its last day, or past yesterday when asked late, and is asked again then.
    /// </summary>
    public static (LifeAnswered? Answered, string? Error) Answered(LifeEntry entry, string? answer, DateOnly today, LifeSettings settings)
    {
        if (entry.Kind != LifeKinds.Sore)
        {
            return (null, NotSore);
        }

        var given = answer?.Trim();
        if (given is null || !LifeAnswers.All.Contains(given))
        {
            return (null, BadAnswer);
        }

        if (today < entry.From)
        {
            return (null, NotBegun);
        }

        var yesterday = today.AddDays(-1);
        if (given == LifeAnswers.More)
        {
            return (new LifeAnswered((entry.To > yesterday ? entry.To : yesterday).AddDays(settings.MoreDays), null, entry.Joints), null);
        }

        var to = entry.To < today ? entry.To : yesterday < entry.From ? entry.From : yesterday;
        return (new LifeAnswered(to, given, entry.Joints), null);
    }

    /// <summary>
    /// How a race went (docs/training.md → Race day): raced, with a time or without, or didn't race; null takes it
    /// back. Only on its day or after. Didn't race keeps no time.
    /// </summary>
    public static (string? Result, int? Seconds, string? Error) RaceResult(LifeEntry entry, RaceResultRequest request, DateOnly today, RaceSettings settings)
    {
        if (entry.Kind != LifeKinds.Race)
        {
            return (null, null, NotRace);
        }

        var result = request.Result?.Trim();
        if (result is null)
        {
            return (null, null, null);
        }

        if (!RaceResults.All.Contains(result))
        {
            return (null, null, BadResult);
        }

        if (today < entry.From)
        {
            return (null, null, NotRaceDay);
        }

        if (result == RaceResults.Skipped)
        {
            return (result, null, null);
        }

        if (request.Seconds is { } seconds && (seconds < settings.MinSeconds || seconds > settings.MaxSeconds))
        {
            return (null, null, BadSeconds(settings));
        }

        return (result, request.Seconds, null);
    }

    public static void Apply(LifeEntry entry, LifeEvent row)
    {
        // A race keeps how it went while its day stays: a new name, type or note changes no result.
        var keepResult = entry.Kind == LifeKinds.Race && row.Kind == LifeKinds.Race && row.FromDate == entry.From;
        row.Kind = entry.Kind;
        row.FromDate = entry.From;
        row.ToDate = entry.To;
        row.Mode = entry.Mode;
        row.Equipment = [.. entry.Equipment];
        row.Minutes = entry.Minutes;
        row.Joints = [.. entry.Joints];
        row.PlanDays = [.. entry.PlanDays.Select(pair => $"{pair.Key}={pair.Value.ToString(CultureInfo.InvariantCulture)}")];
        row.Note = entry.Note;
        row.Name = entry.Name;
        if (keepResult)
        {
            return;
        }

        // Saved again (Change, or Undo of Better now or an answer), a Sore or hurt asks again on its last day.
        row.Answer = null;
        row.Seconds = null;
    }

    /// <summary>"plan-id=2" pairs, as stored; a pair that doesn't read is left out.</summary>
    public static IReadOnlyDictionary<Guid, int> ParseDays(IEnumerable<string>? pairs)
    {
        var days = new Dictionary<Guid, int>();
        foreach (var pair in pairs ?? [])
        {
            var at = pair.IndexOf('=');
            if (at > 0 && Guid.TryParse(pair[..at], out var plan) && int.TryParse(pair[(at + 1)..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var count))
            {
                days[plan] = count;
            }
        }

        return days;
    }
}

/// <summary>
/// The person's life events as the counting reads them: which days the plans wait, how many days a plan keeps in a
/// Busy week, how much of a break was told about, and the days around a race a review leaves out.
/// <see cref="None"/> changes nothing.
/// </summary>
public sealed class LifeCalendar(IEnumerable<LifeEntry> events)
{
    private IReadOnlyList<RaceWindow>? races;

    public static readonly LifeCalendar None = new([]);

    /// <summary>The person's life events, every one: a few a year.</summary>
    public static async Task<LifeCalendar> ReadAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        new((await db.LifeEvents.AsNoTracking().Where(row => row.UserId == userId).ToListAsync(cancellationToken)).Select(LifeEntry.Of));

    public IReadOnlyList<LifeEntry> Events { get; } = [.. events];

    /// <summary>Every race's days (<see cref="Races.Windows"/>), by date.</summary>
    public IReadOnlyList<RaceWindow> RaceDays => races ??= Races.Windows(Events, TrainingNumbers.Current.Race);

    /// <summary>
    /// The plans wait on this day (<see cref="LifeEntry.Waits"/>): it isn't one of their days. Around a race it
    /// depends on the plan's <paramref name="kind"/> (<see cref="RaceWindow.Waits"/>); with none, the race day and
    /// the day after.
    /// </summary>
    public bool Waits(DateOnly day, string? kind = null) =>
        Events.Any(entry => entry.Waits && entry.Covers(day)) || RaceDays.Any(race => race.Waits(day, kind));

    /// <summary>
    /// A review leaves this day out (<see cref="RaceWindow.Quiet"/>): race week to the easy days' end for lifting,
    /// the taper to the easy days' end for runs.
    /// </summary>
    public bool Quiet(DateOnly day, bool runs) => Races.Quiet(RaceDays, day, runs);

    /// <summary>Workouts are lighter on this day: Not 100% training lighter, or a race's week before it (<see cref="RaceWindow.InWeek"/>).</summary>
    public bool Lighter(DateOnly day) =>
        Events.Any(entry => entry.Kind == LifeKinds.Sick && entry.Mode == LifeModes.Lighter && entry.Covers(day)) || RaceDays.Any(race => race.InWeek(day));

    /// <summary>The days <paramref name="planId"/> keeps in the week from <paramref name="weekStart"/>, when Busy with fewer days falls in it.</summary>
    public int? BusyDays(Guid? planId, DateOnly weekStart)
    {
        if (planId is not { } id)
        {
            return null;
        }

        var weekEnd = weekStart.AddDays(6);
        return Events
            .Where(entry => entry.Kind == LifeKinds.Busy && entry.Mode == LifeModes.Fewer && entry.From <= weekEnd && weekStart <= entry.To)
            .Select(entry => entry.PlanDays.TryGetValue(id, out var days) ? days : (int?)null)
            .FirstOrDefault(days => days is not null);
    }

    /// <summary>
    /// The days from <paramref name="from"/> to <paramref name="to"/> an Away or a Not 100% covers, or a race's from
    /// its first day with no heavy legs to its easy days' end: a break the person told about.
    /// </summary>
    public int Told(DateOnly from, DateOnly to)
    {
        var told = 0;
        for (var day = from; day <= to; day = day.AddDays(1))
        {
            if (Events.Any(entry => entry.Kind is LifeKinds.Away or LifeKinds.Sick && entry.Covers(day))
                || RaceDays.Any(race => race.NoLegsFrom <= day && day <= race.EasyTo))
            {
                told++;
            }
        }

        return told;
    }
}
