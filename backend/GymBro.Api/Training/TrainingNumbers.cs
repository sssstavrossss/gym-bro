using System.Text.Json;

namespace GymBro.Api.Training;

/// <summary>How wide an estimated max's range is, up to this many reps to failure (reps + RIR).</summary>
public sealed record EstimateSpread(int ToFailure, decimal Spread);

/// <summary>Estimated max: which sets count, and how rough the estimate is (docs/training.md → Workout numbers).</summary>
public sealed record EstimateSettings(int MaxReps, int RoughAbove, IReadOnlyList<EstimateSpread> Spreads);

/// <summary>
/// Weeks on plan: a plan week counts when this share of its days are done, a week with no plan when it has
/// <see cref="FreeWorkouts"/>. A run carries up to <see cref="PauseWeeks"/> missed weeks.
/// </summary>
public sealed record WeeksOnSettings(decimal PlanShare, int PauseWeeks, int FreeWorkouts);

/// <summary>From this many days away, the first weight back is this share of the usual one.</summary>
public sealed record EaseBackTier(int FromDays, decimal Share);

/// <summary>
/// Easing back in after a break (docs/training.md → Long breaks): a muscle group untrained for
/// <see cref="AwayDays"/> or more counts as a break, the first weight back is the tier's share of the usual one, each
/// good session closes <see cref="CloseShare"/> of the gap left, and after <see cref="RampSessions"/> sessions back
/// the break is over whatever the weight.
/// </summary>
public sealed record EaseBackSettings(int AwayDays, IReadOnlyList<EaseBackTier> Tiers, decimal CloseShare, int RampSessions)
{
    /// <summary>The share for a break this many days long: the last tier it reaches, or null under the first.</summary>
    public decimal? ShareFor(int days) =>
        Tiers.Where(tier => days >= tier.FromDays).OrderByDescending(tier => tier.FromDays).Select(tier => (decimal?)tier.Share).FirstOrDefault();
}

/// <summary>DOTS for one sex: the polynomial's coefficients, highest power first, and the body weights it holds for.</summary>
public sealed record DotsSettings(IReadOnlyList<decimal> Coefficients, decimal MinKg, decimal MaxKg);

/// <summary>
/// Estimated VO2 max from runs (Daniels' formula): which exercises are runs, the runs that count (a distance and a time
/// in range), how far back the best run counts, and the likely range, as a share, wider for each week the best run is old.
/// </summary>
public sealed record Vo2Settings(
    IReadOnlyList<string> Exercises, decimal MinMetres, int MinSeconds, int MaxSeconds, int LookBackDays, decimal Likely, decimal LikelyPerWeekOld, decimal FiveKMetres);

/// <summary>
/// Home's Training numbers card (docs/training.md → Training numbers card): the default big three, the most lines a
/// chart draws, the likely range as a share of an estimate's (the possible range is twice the likely, as weight's
/// bands), how long a lift's last est. max still counts toward a total, the workouts an exercise needs in the dates to
/// count in the Strength Index, the cardio minutes a week aimed at, DOTS by sex, where a diet phase changes, when a
/// week's protein counts, when a cut is steep, and what the log shows as a light week. The rest of the Strength page's
/// numbers (<c>card.strength</c>) and all of This week's (<c>card.week</c>) are the app's alone.
/// </summary>
public sealed record CardSettings(
    IReadOnlyList<string> BigThree,
    int Lines,
    decimal LikelyShare,
    int StaleAfterDays,
    int IndexMinWorkouts,
    int CardioMinutesAWeek,
    IReadOnlyDictionary<string, DotsSettings> Dots,
    Vo2Settings Vo2,
    PhaseSettings Phases,
    CardProteinSettings Protein,
    CutSettings Cut,
    CardStrengthSettings Strength);

/// <summary>The Strength page's numbers the API reads too: the app's fit's break, and the light weeks (<see cref="LightWeeks"/>).</summary>
public sealed record CardStrengthSettings(StrengthFitSettings Fit, LightWeekSettings LightWeek);

/// <summary>A gap of more than <see cref="BreakDays"/> days between two days with a lift is a break.</summary>
public sealed record StrengthFitSettings(int BreakDays);

/// <summary>
/// A week the log shows was light (docs/training.md → How the Strength line is worked out → Light weeks): a lift's best
/// est. max of the week is held against the median of its best in its last <see cref="Of"/> normal weeks, once it has
/// <see cref="Earlier"/> of them. The week is low when <see cref="Lifts"/> lifts or more can be judged, on
/// <see cref="Days"/> trained days or more, and at least <see cref="Share"/> of them are more than <see cref="Drop"/> under.
/// </summary>
public sealed record LightWeekSettings(int Of, int Earlier, decimal Drop, decimal Share, int Lifts, int Days);

/// <summary>
/// A week's protein on the card (<see cref="ProteinWeeks"/>): a day counts when its logged calories are at least
/// <see cref="EnoughKcal"/> of its calorie target, and a past week has an average from <see cref="MinDays"/> counted days.
/// </summary>
public sealed record CardProteinSettings(decimal EnoughKcal, int MinDays);

/// <summary>
/// A cut that's steep for building muscle (<see cref="SteepCut"/>): eating <see cref="SteepShare"/> or more of the burn
/// under it, on average over the last <see cref="Days"/> days, of which <see cref="MinDays"/> need food logged. It
/// matters to someone who trained <see cref="Workouts"/> times or more in each of the last <see cref="Weeks"/> weeks.
/// </summary>
public sealed record CutSettings(decimal SteepShare, int Days, int MinDays, int Weeks, int Workouts);

/// <summary>
/// A target's calories as a share of its burn: under <see cref="CutBelow"/> is a cut, over <see cref="BulkAbove"/> a
/// bulk, between them maintaining (Home's Strength page, docs/training.md → Training card pages).
/// </summary>
public sealed record PhaseSettings(decimal CutBelow, decimal BulkAbove);

/// <summary>
/// A block's review (docs/training.md → Block review): a lift is up at <see cref="Up"/> or more and down at
/// <see cref="Down"/> or more the other way, first <see cref="WindowWeeks"/> weeks against the last working ones. It
/// worked when at least <see cref="UpShare"/> of the <see cref="MainLifts"/> main lifts went up and at most
/// <see cref="MaxDown"/> dropped (on a cut, holding counts as up); it didn't move when none went up; under
/// <see cref="MinDone"/> of the workouts done is too little to tell. <see cref="RirGap"/>: reps in reserve this far
/// from the plan's is worth a tip. Protein is hit at <see cref="ProteinHit"/> of its target, and is a tip when hit
/// on under <see cref="ProteinShare"/> of the days logged. A muscle <see cref="UnderBy"/> sets a week under its aim
/// is a tip. Up next offers the review for <see cref="OfferDays"/> after the block ends. <see cref="Tips"/> is the
/// order tips are tried in; the first that applies is the one shown.
/// <para>
/// A Hybrid block judges its <see cref="HybridLifts"/> main lifts with its circuits and runs. A Cardio or Mobility
/// plan is reviewed every <see cref="PeriodWeeks"/> weeks (<see cref="PeriodReview"/>): a run is up when it went
/// <see cref="Further"/> further at about the same pace, or felt <see cref="EasierBy"/> easier on the 1–10 effort
/// scale; without a pace to compare, <see cref="KeptUp"/> of the workouts done is kept it up and <see cref="MinDone"/>
/// on and off. An area stretched in under <see cref="RareShare"/> of the sessions is a tip; Shorter suggests
/// <see cref="ShorterShare"/> of the usual time, and More time <see cref="MoreShare"/> more. <see cref="PeriodTips"/>
/// orders the period's tips.
/// </para>
/// </summary>
public sealed record ReviewSettings(
    decimal Up,
    decimal Down,
    decimal MinDone,
    decimal UpShare,
    int MaxDown,
    int WindowWeeks,
    int MainLifts,
    decimal RirGap,
    decimal ProteinHit,
    decimal ProteinShare,
    decimal UnderBy,
    int OfferDays,
    IReadOnlyList<string> Tips,
    int HybridLifts,
    int PeriodWeeks,
    decimal KeptUp,
    decimal Further,
    int EasierBy,
    decimal RareShare,
    decimal ShorterShare,
    decimal MoreShare,
    IReadOnlyList<string> PeriodTips);

/// <summary>
/// Life events (docs/training.md → Life events): the most days each kind can run (<see cref="MaxDays"/>, by kind), how
/// far back one can start (<see cref="PastDays"/>, to tell the plans about days already gone) and ahead (<see cref="AheadDays"/>),
/// the note's length, and the minutes Away with kit or Busy with shorter workouts can have. Sore or hurt: it's asked
/// how it went for <see cref="AskDays"/> after its last day, the exercises it swapped come back lighter for
/// <see cref="EaseDays"/>, and A week more adds <see cref="MoreDays"/>. A squat or lunge it can't swap for the same
/// movement takes one of <see cref="StandIns"/> (by slot), and for <see cref="BikeFor"/> the <see cref="Runs"/> (a
/// session-logged Cardio workout named with one of <see cref="RunWords"/>) go on <see cref="Bike"/>. Away with no bar
/// to hang from, a library exercise named with one of <see cref="BarWords"/> (a V-bar pull-up) isn't there.
/// </summary>
public sealed record LifeSettings(
    IReadOnlyDictionary<string, int> MaxDays,
    int PastDays,
    int AheadDays,
    int NoteMax,
    int MinMinutes,
    int MaxMinutes,
    int AskDays,
    int EaseDays,
    int MoreDays,
    IReadOnlyDictionary<string, IReadOnlyList<string>> StandIns,
    IReadOnlyList<string> BikeFor,
    IReadOnlyList<string> Runs,
    IReadOnlyList<string> RunWords,
    string Bike,
    IReadOnlyList<string> BarWords);

/// <summary>A race type's distance in km (null for none), its taper, its days with no heavy legs before it and its easy days after it.</summary>
public sealed record RaceType(decimal? Km, int Taper, int Legs, int Easy);

/// <summary>
/// Race day (docs/training.md → Plans side by side → Race day): each type's days (<see cref="Types"/>), how runs
/// step down in the taper and after, race week's days and when it's the block's lighter week, the first legs workout
/// back, and the time and name's limits. See <c>race._about</c> in <c>shared/training-numbers.json</c>.
/// </summary>
public sealed record RaceSettings(
    IReadOnlyDictionary<string, RaceType> Types,
    decimal TaperFrom,
    decimal TaperTo,
    int DayBeforeMinutes,
    decimal EasyShare,
    int WeekDays,
    int EarlyWithin,
    IReadOnlyList<string> BackLighter,
    int BackDays,
    int NameMax,
    int MinSeconds,
    int MaxSeconds,
    int RoundMinutes,
    int MinMinutes);

/// <summary>A priority you can pick and the grid's muscles it stands for, or for a group or an area, its priority muscles.</summary>
public sealed record PriorityPick(string Id, IReadOnlyList<string> Muscles);

/// <summary>
/// Plans that grow (docs/training.md → Plans that grow): what can be picked, at most <see cref="Limits"/> of each kind
/// (area, group, muscle). A group or muscle starts at the top of its range and gains <see cref="StepPerWeek"/> sets a
/// week at each of <see cref="StepWeeks"/>, or <see cref="EasyStepWeeks"/> after a block answered Too easy and
/// <see cref="HardStepWeeks"/> after Too much. A block that begins on a gain takes the first of <see cref="GainStepWeeks"/>
/// it doesn't have as a step more (docs/training.md → Life events). An exercise has at most <see cref="BaseMax"/> sets before the steps and
/// <see cref="PeakMax"/> after them; one gives up sets down to <see cref="MinSets"/>, and a muscle that isn't a
/// priority keeps <see cref="KeepSets"/> a week (or what it had, if fewer), enough to hold on to it. A priority may take a workout up to <see cref="OverTime"/> over its time (0.1: 60 minutes to 66) once the others gave up what they can and every rest in it went <see cref="RestCut"/> seconds shorter (not under <see cref="RestFloor"/>). An area brings an exercise in only
/// for <see cref="AreaBrings"/>, the big muscles, so the time it frees isn't spent on shrugs and wrist curls.
/// </summary>
public sealed record PrioritySettings(
    IReadOnlyDictionary<string, int> Limits,
    IReadOnlyList<PriorityPick> Muscles,
    IReadOnlyList<PriorityPick> Groups,
    IReadOnlyList<PriorityPick> Areas,
    IReadOnlyList<string> AreaBrings,
    IReadOnlyList<int> StepWeeks,
    IReadOnlyList<int> EasyStepWeeks,
    IReadOnlyList<int> HardStepWeeks,
    IReadOnlyList<int> GainStepWeeks,
    int StepPerWeek,
    int BaseMax,
    int PeakMax,
    int MinSets,
    int KeepSets,
    decimal OverTime,
    int RestCut,
    int RestFloor);

/// <summary>
/// A Cardio plan's weeks (docs/training.md → The plan library → Weeks): a session logged at <paramref name="HardEffort"/>
/// or more felt Hard, so its week is offered again; What next shows for <paramref name="FinishedDays"/> after the last
/// week is done.
/// </summary>
public sealed record RunWeekSettings(int HardEffort, int FinishedDays);

/// <summary>
/// Import a plan (docs/training.md → Importing a plan): what a read takes, how many imported plans one person keeps,
/// and the rules a plan made from your workouts follows. See <c>imports._about</c> in <c>shared/training-numbers.json</c>.
/// </summary>
public sealed record ImportSettings(
    int MaxText,
    int MaxPhotos,
    int MaxPdfBytes,
    int MaxPdfPages,
    int MaxSaved,
    int MaxWorkouts,
    int MaxExercises,
    int Weeks,
    int MaxWeeks,
    int AddedMinutes,
    decimal KmMinutes,
    int MinWorkouts,
    int MinRepeats,
    decimal SameShare,
    decimal KeepShare,
    int StrengthReps,
    decimal StrengthShare,
    int Sets,
    int PieceSets,
    IReadOnlyList<int> Reps,
    int HoldSeconds,
    IReadOnlyDictionary<string, IReadOnlyList<string>> Kinds,
    IReadOnlyList<IReadOnlyList<int>> DefaultDays)
{
    /// <summary>The days a plan of <paramref name="workouts"/> workouts starts on when it names none.</summary>
    public IReadOnlyList<int> DaysFor(int workouts) => DefaultDays[Math.Clamp(workouts, 1, DefaultDays.Count) - 1];
}

/// <summary>
/// Plans side by side (docs/training.md → Plans side by side): how a workout is read as heavy legs, a key run or easy,
/// and how many changes a week one person keeps. The clash rules and Fix's options are the app's
/// (<c>sideBySide._about</c> in <c>shared/training-numbers.json</c>).
/// </summary>
public sealed record SideBySideSettings(
    int LegsSets,
    IReadOnlyList<string> LegsSlots,
    IReadOnlyList<string> LegsMuscles,
    IReadOnlyList<string> NotLegs,
    IReadOnlyList<string> KeyWords,
    IReadOnlyList<string> EasyWords,
    int RepeatsFrom,
    decimal LongestShare,
    int MaxChanges);

/// <summary>
/// Stuck lifts (docs/training.md → Stuck lifts): a lift is flat when its Strength line rose less than <c>Rise</c> over
/// <c>Weeks</c> weeks of training in <c>Reads</c> reads in a row a week apart, with <c>Workouts</c> workouts or more in
/// them. The app works it out. <c>Tries</c> is what you try for one.
/// </summary>
public sealed record PlateauSettings(int Weeks, decimal Rise, int Reads, int Workouts, int LightWeeks, TrySettings Tries);

/// <summary>What you try for a stuck lift: see <c>plateau.tries._about</c>.</summary>
public sealed record TrySettings(
    int Weeks,
    int LighterWeeks,
    int QuietWeeks,
    int AheadDays,
    int MaxSets,
    RangeSwitch Compound,
    RangeSwitch Isolation,
    int RestUp,
    int RestMax,
    decimal Easier);

/// <summary>Another range to try: from a low end of <paramref name="From"/> reps or more, heavy, else light.</summary>
public sealed record RangeSwitch(int From, IReadOnlyList<int> Heavy, IReadOnlyList<int> Light);

/// <summary>
/// Working sets per muscle a week to aim for, by experience ("new", "some", "experienced"): see <c>volume._about</c> in
/// <c>shared/training-numbers.json</c>.
/// </summary>
public sealed record VolumeSettings(IReadOnlyDictionary<string, VolumeTarget> Aims);

/// <summary>
/// What a month's recap (<see cref="Progress.MonthRecap"/>) needs before it says something: see <c>recap._about</c> in
/// <c>shared/training-numbers.json</c>.
/// </summary>
public sealed record RecapSettings(int Months, int FoodDays, int BreakInMonth, RecapWeightSettings Weight);

/// <summary>When a month's weight is known at its end, and what a change needs: days between its two readings, and weigh-ins in the month.</summary>
public sealed record RecapWeightSettings(int NearDays, int SpanDays, int WeighIns);

/// <summary>
/// Every threshold the workout numbers use, from <c>shared/training-numbers.json</c>, which the app reads too, so the
/// phone and the API can't disagree and a value changes without a change to the rules. Pass another instance in tests.
/// </summary>
public sealed record TrainingNumbers(
    EstimateSettings EstimatedMax,
    decimal SameWithin,
    IReadOnlyDictionary<string, IReadOnlyList<string>> Records,
    IReadOnlyList<string> Announce,
    int RepRecordsUpTo,
    decimal PaceMinMetres,
    int WeekStartsOn,
    WeeksOnSettings WeeksOn,
    EaseBackSettings EaseBack,
    IReadOnlyDictionary<string, decimal> BodyWeightShares,
    CardSettings Card,
    ReviewSettings Review,
    PrioritySettings Priorities,
    LifeSettings Life,
    RunWeekSettings RunWeeks,
    ImportSettings Imports,
    SideBySideSettings SideBySide,
    VolumeSettings Volume,
    RaceSettings Race,
    PlateauSettings Plateau,
    RecapSettings Recap)
{
    public const string File = "training-numbers.json";

    public static TrainingNumbers Current { get; } = Parse(ReadResource());

    /// <summary>The records an exercise keeps, by what it measures, in the order they're listed.</summary>
    public IReadOnlyList<string> RecordsFor(string measure) => Records.TryGetValue(measure, out var kinds) ? kinds : [];

    /// <summary>The first day of <paramref name="day"/>'s week (0 = Monday, as plan weekdays are).</summary>
    public DateOnly WeekStart(DateOnly day) => day.AddDays(-((((int)day.DayOfWeek + 6) % 7 - WeekStartsOn + 7) % 7));

    public static TrainingNumbers Parse(string json) =>
        JsonSerializer.Deserialize<TrainingNumbers>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))
        ?? throw new InvalidOperationException($"{File} was empty.");

    private static string ReadResource()
    {
        var assembly = typeof(TrainingNumbers).Assembly;
        var name = assembly.GetManifestResourceNames().Single(resource => resource.EndsWith(File, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException($"{File} is missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}

/// <summary>The kinds of record an exercise can keep (<see cref="TrainingNumbers.Records"/> picks them per measure).</summary>
public static class RecordKinds
{
    /// <summary>The best set's estimated max.</summary>
    public const string EstimatedMax = "estimatedMax";

    /// <summary>The most weight on a set.</summary>
    public const string Heaviest = "heaviest";

    /// <summary>The best weight for at least N reps, per N (<see cref="ExerciseRecords.RepRecords"/>).</summary>
    public const string RepRecord = "repRecord";

    /// <summary>The most kg × reps in one set.</summary>
    public const string BestSet = "bestSet";

    /// <summary>The most kg × reps in one workout.</summary>
    public const string BestSession = "bestSession";

    public const string MostReps = "mostReps";
    public const string MostRepsSession = "mostRepsSession";

    /// <summary>The longest set in seconds: a hold, or a run.</summary>
    public const string LongestTime = "longestTime";

    public const string MostTimeSession = "mostTimeSession";
    public const string LongestDistance = "longestDistance";

    /// <summary>Seconds per km on a set of at least <see cref="TrainingNumbers.PaceMinMetres"/>. Lower is better.</summary>
    public const string BestPace = "bestPace";
}
