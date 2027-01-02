using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>What can still be done with a draft, or with a change to the running plan.</summary>
public static class AiDraftStates
{
    /// <summary>It can be saved.</summary>
    public const string Draft = "draft";

    public const string Saved = "saved";

    /// <summary>There is a newer one, and only the newest can be saved.</summary>
    public const string Older = "older";

    /// <summary>Saving it now would make something else than it shows.</summary>
    public const string Changed = "changed";
}

/// <summary>
/// A draft, or a change to the running plan, as it stands now. <paramref name="Says"/> is what saving it changes, or what became of it.
/// <paramref name="FirstOn"/> has the first day of each of its workouts, while that is still ahead.
/// </summary>
public sealed record AiDraftNow(string State, IReadOnlyList<string> Says, IReadOnlyList<DateOnly?>? FirstOn = null, bool CanUndo = false) : AiAnswer;

/// <summary>
/// Saving a plan drafted by talking, and taking it back (README → Connected AIs). A draft is kept as what was said for
/// it, and the plan is made from that again when it's saved. It is only saved while it's still the plan the draft
/// showed. Every step can be asked for twice: the second time changes nothing.
/// </summary>
public static class AiPlanSaves
{
    public static async Task<Guid> KeepAsync(AppDbContext db, AiCaller caller, AiDraftAsk ask, string mark, CancellationToken cancellationToken)
    {
        var draft = new AiPlanDraft
        {
            Id = Guid.NewGuid(),
            ConnectionId = caller.ConnectionId,
            UserId = caller.UserId,
            Ask = JsonSerializer.Serialize(ask, AiServer.Json),
            Mark = mark,
        };
        db.AiPlanDrafts.Add(draft);
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(row => row.PlanId == null)
            .OrderByDescending(row => row.Number)
            .Skip(AiLimits.DraftsKept)
            .ExecuteDeleteAsync(cancellationToken);
        return draft.Id;
    }

    public static async Task<AiDraftNow> LookAsync(AppDbContext db, AiPerson person, AiCaller caller, string draft, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        return person.Sign((await FindAsync(db, person, caller, draft, cancellationToken)).Now);
    }

    /// <summary>How a draft stands, and what the person agrees to before it becomes their plan, or is taken back. That's null when it can't be done now.</summary>
    public static async Task<(AiDraftNow Now, string? Question)> QuestionAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string draft, bool undo, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        var (now, row, made) = await FindAsync(db, person, caller, draft, cancellationToken);
        string? question = null;
        if (undo && now.CanUndo)
        {
            var plan = await db.TrainingPlans.AsNoTracking().FirstAsync(item => item.Id == row!.PlanId && item.UserId == person.UserId, cancellationToken);
            question = $"Undo saving {AiPlans.NameOf(plan.Name, plan.Kind, plan.Split)}? The plan it took over from, if there was one, runs again. Your training goes back to how it was, unless you changed it since.";
        }
        else if (!undo && made is not null)
        {
            var name = AiPlans.NameOf(null, made.Kind, made.Answers.Split);
            question = $"Save {name} as your plan, on {AiPlanDrafts.And(AiPlans.DaysOf(made.Answers.Weekdays))}? {string.Join(" ", now.Says)}";
        }

        return (person.Sign(now), question);
    }

    public static async Task<AiDraftNow> SaveAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string draft, DateTimeOffset at, CancellationToken cancellationToken)
    {
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var (now, row, made) = await FindAsync(db, person, caller, draft, cancellationToken);
        if (row is null || made is null)
        {
            caller.ChangedNothing();
            return person.Sign(now);
        }

        var before = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(profile => profile.UserId == person.UserId, cancellationToken);
        row.TrainingBefore = before is not null && TrainingSettings.Of(before) is { } training ? Kept(training) : null;
        var actives = await db.TrainingPlans.Active().Where(plan => plan.UserId == person.UserId).ToListAsync(cancellationToken);
        var saved = await PlanSaves.SaveAsync(db, person.UserId, new PlanSave(made.Answers, made.Kind, made.Workouts, actives), person.Today, at, cancellationToken);
        row.PlanId = saved.Id;
        await db.SaveChangesAsync(cancellationToken);
        (now, _, _) = await FindAsync(db, person, caller, draft, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return person.Sign(now);
    }

    public static async Task<AiDraftNow> UndoAsync(AppDbContext db, AiPerson person, AiCaller caller, string draft, CancellationToken cancellationToken)
    {
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var (now, row, _) = await FindAsync(db, person, caller, draft, cancellationToken);
        if (row is null || !now.CanUndo)
        {
            caller.ChangedNothing();
            return person.Sign(now);
        }

        var plan = await db.TrainingPlans.FirstAsync(item => item.Id == row.PlanId && item.UserId == person.UserId, cancellationToken);
        var profile = await db.Profiles.FirstOrDefaultAsync(item => item.UserId == person.UserId, cancellationToken);
        // What the person set in Your training since then stays.
        if (profile is not null && TrainingSettings.Of(profile) is { } training && Kept(training) == Kept(TrainingSettings.From(PlanRules.AnswersOf(plan))))
        {
            if (row.TrainingBefore is { } before)
            {
                JsonSerializer.Deserialize<TrainingSettings>(before, AiServer.Json)!.SaveTo(profile);
            }
            else
            {
                TrainingSettings.Clear(profile);
            }
        }

        row.PlanId = null;
        row.TrainingBefore = null;
        // Before the plans change: only one plan of a kind can run, and the draft would hold on to the one that goes.
        await db.SaveChangesAsync(cancellationToken);
        await PlanSaves.UndoAsync(db, plan, cancellationToken);
        (now, _, _) = await FindAsync(db, person, caller, draft, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return person.Sign(TakenBack(now));
    }

    /// <summary>How something stands once it's taken back. One that can't be saved again says first that taking it back worked.</summary>
    internal static AiDraftNow TakenBack(AiDraftNow now) => now.State switch
    {
        AiDraftStates.Older => now with { Says = ["It's taken back. There's a newer one, so this one can't be saved again."] },
        AiDraftStates.Changed => now with { Says = ["It's taken back. Something it was made from has changed, so it can't be saved again."] },
        _ => now,
    };

    /// <summary>The plan of one of the connection's own drafts, for a question about it.</summary>
    internal static async Task<AiPlanDrafts.Made> DraftedAsync(AppDbContext db, AiPerson person, AiCaller caller, string draft, CancellationToken cancellationToken)
    {
        var row = Guid.TryParse(draft, out var id) ? await Of(db, caller).AsNoTracking().FirstOrDefaultAsync(item => item.Id == id, cancellationToken) : null;
        if (row?.PlanId is not null)
        {
            throw new McpException("That draft was saved. Call this without `draft` to look in the plan they have now.");
        }

        return row is not null && await AgainAsync(db, person, row, cancellationToken) is { } made
            ? made
            : throw new McpException("That draft can't be used any more. Call draft_plan again with everything said so far, and use the new `draft`.");
    }

    /// <summary>A connection's own drafts. One AI can't see or save what another drafted.</summary>
    private static IQueryable<AiPlanDraft> Of(AppDbContext db, AiCaller caller) =>
        db.AiPlanDrafts.Where(row => row.UserId == caller.UserId && row.ConnectionId == caller.ConnectionId);

    /// <summary>How a draft stands, and the plan to save while it can be saved.</summary>
    private static async Task<(AiDraftNow Now, AiPlanDraft? Row, AiPlanDrafts.Made? Made)> FindAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string draft, CancellationToken cancellationToken)
    {
        var row = Guid.TryParse(draft, out var id) ? await Of(db, caller).FirstOrDefaultAsync(item => item.Id == id, cancellationToken) : null;
        if (row?.PlanId is { } planId)
        {
            return (await SavedAsync(db, person, caller, planId, cancellationToken), row, null);
        }

        var number = row?.Number ?? 0;
        var newer = await Of(db, caller).AnyAsync(item => item.Number > number, cancellationToken);
        if (row is null)
        {
            // It may have been saved, by a connection the person has replaced since.
            return (new AiDraftNow(newer ? AiDraftStates.Older : AiDraftStates.Changed, ["This draft isn't kept any more. If you saved it, look for the plan in Gym Bro."]), null, null);
        }

        if (newer)
        {
            return (new AiDraftNow(AiDraftStates.Older, ["There's a newer draft, so this one can't be saved."]), row, null);
        }

        if (await AgainAsync(db, person, row, cancellationToken) is not { } made)
        {
            return (new AiDraftNow(AiDraftStates.Changed, ["Your plan, Your training or Gym Bro itself changed after this draft was made, so it can't be saved."]), row, null);
        }

        var start = await AiPlanDrafts.StartAsync(db, person, made.Kind, made.Answers.Weekdays, made.Workouts, cancellationToken);
        return (
            new AiDraftNow(
                AiDraftStates.Draft,
                AiPlanDrafts.OnceMade(made, start, person.Today, caller.MaySee(AiRights.Notes)),
                AiPlanDrafts.FirstOn(start, made.Workouts)),
            row,
            made);
    }

    /// <summary>The draft's plan made again, or null when it would be another one now.</summary>
    private static async Task<AiPlanDrafts.Made?> AgainAsync(AppDbContext db, AiPerson person, AiPlanDraft row, CancellationToken cancellationToken)
    {
        try
        {
            var made = await AiPlanDrafts.WorkOutAsync(db, person.UserId, JsonSerializer.Deserialize<AiDraftAsk>(row.Ask, AiServer.Json)!, cancellationToken);
            return made.Mark == row.Mark ? made : null;
        }
        // Gym Bro had an answer for it then, and doesn't now.
        catch (McpException)
        {
            return null;
        }
    }

    private static async Task<AiDraftNow> SavedAsync(AppDbContext db, AiPerson person, AiCaller caller, Guid planId, CancellationToken cancellationToken)
    {
        var plan = await db.TrainingPlans.AsNoTracking().FirstAsync(row => row.Id == planId && row.UserId == person.UserId, cancellationToken);
        if (plan.Status != PlanStatuses.Active)
        {
            return new AiDraftNow(AiDraftStates.Saved, ["It was saved, and has ended since."]);
        }

        if (!await PlanSaves.CanUndoAsync(db, plan, cancellationToken))
        {
            return new AiDraftNow(AiDraftStates.Saved, ["It's saved, and it's running in Gym Bro."]);
        }

        var workouts = PlanWorkouts.Parse(plan.Workouts);
        var start = await AiPlanDrafts.StartAsync(db, person, plan.Kind, plan.Weekdays, workouts, cancellationToken);
        var past = await PlanSaves.TookOverFrom(db, plan).AsNoTracking().ToListAsync(cancellationToken);
        return new AiDraftNow(
            AiDraftStates.Saved,
            [
                .. AiPlanDrafts.StartLines(start, workouts, person.Today, caller.MaySee(AiRights.Notes)),
                .. past.Select(row => $"{AiPlans.NameOf(row.Name, row.Kind, row.Split)} is under Past plans, with its history."),
            ],
            AiPlanDrafts.FirstOn(start, workouts),
            CanUndo: true);
    }

    /// <summary>Your training as saving a plan changes it. Growth follows your diet isn't one of a plan's answers.</summary>
    private static string Kept(TrainingSettings training) => JsonSerializer.Serialize(training with { FollowDiet = null }, AiServer.Json);
}
