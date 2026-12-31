using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>
/// Your training: the answers every new plan starts from, saved on the account (README, Your training). The goal and
/// the days stay with each plan. Making or editing a plan saves its answers here too, so the two agree.
/// <see cref="FollowDiet"/> is Growth follows your diet (Life events); null when sent means keep what's saved.
/// </summary>
public sealed record TrainingSettings(int Minutes, string Experience, IReadOnlyList<string> Equipment, IReadOnlyList<string> GoEasy, bool WarmUp, bool CoolDown, IReadOnlyList<string>? Priorities = null, bool? FollowDiet = null)
{
    /// <summary>The profile's, or null until first saved.</summary>
    public static TrainingSettings? Of(Profile profile) =>
        profile.TrainingMinutes is { } minutes && profile.TrainingExperience is { } experience
            ? new(minutes, experience, profile.TrainingEquipment ?? [], profile.TrainingGoEasy ?? [], profile.TrainingWarmUp ?? false, profile.TrainingCoolDown ?? false, profile.TrainingPriorities ?? [], profile.TrainingFollowDiet ?? true)
            : null;

    /// <summary>A plan's answers, as they're kept for the next plan.</summary>
    public static TrainingSettings From(PlanAnswers answers) =>
        new(answers.Minutes, answers.Experience, answers.Equipment, answers.GoEasy, answers.WarmUp, answers.CoolDown, answers.Priorities ?? []);

    /// <summary>Checks what the app sends, or returns the first thing wrong (the plan's own messages).</summary>
    public static (TrainingSettings? Settings, string? Error) Check(TrainingSettingsRequest request)
    {
        var (kit, error) = PlanRules.CheckKit(request.Minutes, request.Experience, request.Equipment, request.GoEasy);
        if (kit is not { } checkedKit)
        {
            return (null, error);
        }

        // Left out, the saved priorities stay as they were (an app from before them doesn't send them).
        var (priorities, prioritiesError) = request.Priorities is null ? ([], null) : Training.Priorities.Check(request.Priorities);
        return priorities is null
            ? (null, prioritiesError)
            : (new(checkedKit.Minutes, checkedKit.Experience, checkedKit.Equipment, checkedKit.GoEasy, request.WarmUp ?? false, request.CoolDown ?? false, request.Priorities is null ? null : priorities, request.FollowDiet), null);
    }

    /// <summary>Back to never saved. Growth follows your diet has its own switch, and stays.</summary>
    public static void Clear(Profile profile)
    {
        profile.TrainingMinutes = null;
        profile.TrainingExperience = null;
        profile.TrainingEquipment = null;
        profile.TrainingGoEasy = null;
        profile.TrainingWarmUp = null;
        profile.TrainingCoolDown = null;
        profile.TrainingPriorities = null;
    }

    public void SaveTo(Profile profile)
    {
        profile.TrainingMinutes = Minutes;
        profile.TrainingExperience = Experience;
        profile.TrainingEquipment = [.. Equipment];
        profile.TrainingGoEasy = [.. GoEasy];
        profile.TrainingWarmUp = WarmUp;
        profile.TrainingCoolDown = CoolDown;
        if (Priorities is not null)
        {
            profile.TrainingPriorities = [.. Priorities];
        }

        if (FollowDiet is { } follow)
        {
            profile.TrainingFollowDiet = follow;
        }
    }
}

/// <summary>Your training, as the app sends it: every field, each time.</summary>
public sealed class TrainingSettingsRequest
{
    public int? Minutes { get; set; }

    public string? Experience { get; set; }

    public List<string>? Equipment { get; set; }

    public List<string>? GoEasy { get; set; }

    public bool? WarmUp { get; set; }

    public bool? CoolDown { get; set; }

    /// <summary>Priorities, "group:chest"; null or empty is Balanced.</summary>
    public List<string>? Priorities { get; set; }

    /// <summary>Growth follows your diet; left out, what's saved stays (on until switched off).</summary>
    public bool? FollowDiet { get; set; }
}
