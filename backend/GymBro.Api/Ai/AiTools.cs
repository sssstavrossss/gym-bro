using System.ComponentModel;
using GymBro.Api.Configuration;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.Extensions.Options;
using ModelContextProtocol;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace GymBro.Api.Ai;

/// <summary>
/// The tools a connected AI has (README → Connected AIs). Each says which rights it needs (<see cref="SeesAttribute"/>)
/// and which days it looked at; <see cref="AiGate"/> does the rest. The descriptions are what the AI chooses by.
/// </summary>
[McpServerToolType]
public sealed class AiTools(AppDbContext db, AiCaller caller, TimeProvider clock, IOptions<AiSignInOptions> signIn)
{
    private const string FromText = "First day, YYYY-MM-DD.";

    private const string ToText = "Last day, YYYY-MM-DD. Today when left out.";

    private const string DraftText = "The draft's `draft`, from draft_plan.";

    private const string ChangeText = "The change's `change`, from prepare_swap.";

    private const string MealText = "The meal's `id`, from prepare_meal.";

    private const string WeighInText = "The weigh-in's `id`, from prepare_weigh_in.";

    private const string AskUndoText = "True to ask whether to take it back, when it was done and they want that.";

    [McpServerTool(Name = "get_week", Title = "Your week", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food, AiRights.Training)]
    [Description("One week, Monday to Sunday, in short: average food against the targets, the weight trend, and workouts done against the plans. This is for looking a week up; to show it to the person, use show_week. `records` counts every kind of best (heaviest, estimated max, most reps), so one set can be several. The goal is the one set now, for a past week too.")]
    public async Task<AiWeekAnswer> GetWeek(
        [Description("Any day in the week, YYYY-MM-DD. This week when left out.")] string? weekOf = null,
        CancellationToken cancellationToken = default)
    {
        var person = await PersonAsync(cancellationToken);
        return await AiWeek.ReadAsync(db, person, WeekOf(person, weekOf), caller.MaySee(AiRights.Food), caller.MaySee(AiRights.Training), cancellationToken);
    }

    [McpServerTool(Name = "show_week", Title = "Show your week", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = $$"""{"resourceUri":"{{AiCards.Week}}"}""")]
    [Sees(AiRights.Food, AiRights.Training)]
    [Description("Shows the person a card with one week, Monday to Sunday, day by day and next to the previous week. Use it when they ask how a week went or is going. The answer holds all that get_week gives and what's on the card, so don't call get_week as well. The card already shows the numbers: say what stands out and don't repeat them. Where a chat can't show cards, tell them the numbers yourself. `workoutsLeft` is a planned workout not done, or not done yet.")]
    public async Task<CallToolResult> ShowWeek(
        [Description("Any day in the week, YYYY-MM-DD. This week when left out.")] string? weekOf = null,
        CancellationToken cancellationToken = default)
    {
        var person = await PersonAsync(cancellationToken);
        return AiCards.Show(await AiWeek.ReadShownAsync(
            db, person, WeekOf(person, weekOf, withTheOneBefore: true), caller.MaySee(AiRights.Food), caller.MaySee(AiRights.Training), signIn.Value.ProgressPage, cancellationToken));
    }

    [McpServerTool(Name = "get_food", Title = "Food and targets", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food)]
    [Description("What was eaten each day against that day's targets, and the averages. The last 7 days when no dates are given, 92 at most. A day that isn't listed has nothing logged. When the dates cover today, it's listed either way, with its target if it has one, and with no `eaten` while nothing is logged yet. A food with no figure for fibre, saturated fat or sodium counts as 0 of it, and a figure none of the foods have is left out: it is unknown, not 0.")]
    public async Task<AiFoodAnswer> GetFood(
        [Description(FromText)] string? from = null,
        [Description(ToText)] string? to = null,
        [Description("List each food too, with its time, amount and macros. 7 days at most.")] bool withFoods = false,
        CancellationToken cancellationToken = default)
    {
        var person = await PersonAsync(cancellationToken);
        var days = Days(person, from, to, 7, withFoods ? AiLimits.EachFoodDays : AiLimits.FoodDays);
        return await AiFood.ReadAsync(db, person, days, withFoods, cancellationToken, withIds: caller.MaySee(AiRights.Meals));
    }

    [McpServerTool(Name = "find_foods", Title = "Foods to log", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("Finds foods to log for prepare_meal: their own foods and recipes, and Gym Bro's food tables with what a food holds. Do one search for each food, all in one call. Every word of a search has to be in the food's name, so use few words and everyday ones, in Norwegian before English: “ris kokt”, “egg kokt”, “brød grovt”, “lettmelk”. Use the brand and the product when they name them or a label shows them. When nothing fits, search again with other words before you estimate.")]
    public async Task<AiFoodSearchAnswer> FindFoods(
        [Description("What to look for, one search for each food.")] string[] searches,
        CancellationToken cancellationToken = default) =>
        await AiFoodSearch.FindAsync(db, await PersonAsync(cancellationToken), searches, cancellationToken);

    [McpServerTool(Name = "prepare_meal", Title = "Prepare a meal", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = $$"""{"resourceUri":"{{AiCards.Meal}}"}""")]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("Puts a meal together from what the person says or shows they ate, ready to log. It logs nothing. Look its foods up with find_foods first. Gym Bro works out the calories and macros, and shows them on a card with the day they add to. `guessed` marks an amount they didn't say. A food with `from` has the numbers you gave, and the rest are Gym Bro's. Round the numbers when you talk. `says` and `worthKnowing` have what to check with them: say it. Use it only when they want something logged, and for food they had, are having or picked for later today. For later, give its `time`. Asked only how many calories something has, answer from find_foods.")]
    public async Task<CallToolResult> PrepareMeal(
        [Description("All that's in the meal, each food on its own.")] AiMealFoodAsk[] foods,
        [Description("What to call the meal, like Lunch.")] string? name = null,
        [Description("The day they had it, YYYY-MM-DD. Today when left out.")] string? date = null,
        [Description("About when they had it, or will today, on their clock, like 13:10. Now when left out. Another day needs it.")] string? time = null,
        [Description("When this corrects a meal from prepare_meal or adds to it: that meal's `id`, logged or not. This one takes its place, so give every food again. `name`, `date` and `time` stay as they were when left out.")] string? insteadOf = null,
        CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiMeals.PrepareAsync(
            db, await PersonAsync(cancellationToken), caller, new AiMealAsk(foods, name, date, time, insteadOf), clock, signIn.Value.LogPage, cancellationToken));

    [McpServerTool(Name = "log_meal", Title = "Log a meal", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("Logs a meal from prepare_meal in the person's log in Gym Bro, each food on its own. Call it only after they heard what's in it and said yes to logging it. One that corrects a logged meal takes its place. `state` says how it stands after this. `says` has why it isn't `logged`, or what to check with them when it is, like a food their log had already: say it. undo_meal takes it back.")]
    public async Task<CallToolResult> LogMeal(
        [Description(MealText)] string meal,
        [Description("For the card, where the person changes amounts: each food's amount, in the meal's order, and 0 to leave it out. Leave it out to log the meal as it is.")] decimal[]? amounts = null,
        CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiMeals.LogAsync(db, await PersonAsync(cancellationToken), caller, meal, amounts, clock, signIn.Value.LogPage, cancellationToken));

    [McpServerTool(Name = "undo_meal", Title = "Undo a logged meal", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("Takes a meal that log_meal logged out of the log again, when the person asks for that. If it took the place of another, that one is back. It works until they change the meal in Gym Bro. After it the meal can be logged again.")]
    public async Task<CallToolResult> UndoMeal([Description(MealText)] string meal, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiMeals.UndoAsync(db, await PersonAsync(cancellationToken), caller, meal, clock, signIn.Value.LogPage, cancellationToken));

    [McpServerTool(Name = "check_meal", Title = "Check a meal", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["app"]}""")]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("How a meal stands now, for its card: whether it can still be logged, or was.")]
    public async Task<CallToolResult> CheckMeal([Description(MealText)] string meal, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiMeals.LookAsync(db, await PersonAsync(cancellationToken), caller, meal, signIn.Value.LogPage, cancellationToken));

    [McpServerTool(Name = "prepare_weigh_in", Title = "Prepare a weigh-in", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = $$"""{"resourceUri":"{{AiCards.WeighIn}}"}""")]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes, AndDoes = AiRights.Meals)]
    [Description("Puts a weigh-in together from what the person says or shows the scale said, ready to log. It logs nothing. Gym Bro shows what it does to their trend. Use it only when they want it logged, and never with a weight you guessed. A day keeps one weigh-in, so another for the same day takes the place of the one there, and `says` tells that. For several days, call it once for each. `asks` is there when the number is far from the others, and every time when their weight is switched off for you: ask them that, like “Did you mean 81.6?”. If they really lost that much without trying, suggest they see a doctor. Judge by the trend, not by this number.")]
    public async Task<CallToolResult> PrepareWeighIn(
        [Description("What the scale showed, in `unit`. Give stones as pounds.")] decimal weight,
        [Description("The unit they said it in: kg or lb.")] string unit,
        [Description("The day they weighed in, YYYY-MM-DD. Today when left out.")] string? date = null,
        [Description("When this corrects a weigh-in from prepare_weigh_in, its weight or its day: that one's `id`, logged or not. This one takes its place. `date` stays as it was when left out.")] string? insteadOf = null,
        CancellationToken cancellationToken = default) =>
        Show(await AiWeighIns.PrepareAsync(
            db, await PersonAsync(cancellationToken), caller, new AiWeighInAsk(weight, unit, date, insteadOf), signIn.Value.TodayPage, cancellationToken));

    [McpServerTool(Name = "log_weigh_in", Title = "Log a weigh-in", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes, AndDoes = AiRights.Meals)]
    [Description("Logs a weigh-in from prepare_weigh_in in Gym Bro. Call it only after they heard the weight and the day and said yes to logging it. `state` says how it stands after this: `logged`, or why it isn't, in `says`. When `asks` is there, it isn't logged: ask them that first. undo_weigh_in takes it back.")]
    public async Task<CallToolResult> LogWeighIn(
        [Description(WeighInText)] string weighIn,
        [Description("True only when `asks` was there, and they said the number is right.")] bool sure = false,
        CancellationToken cancellationToken = default) =>
        Show(await AiWeighIns.LogAsync(db, await PersonAsync(cancellationToken), caller, weighIn, sure, clock, signIn.Value.TodayPage, cancellationToken));

    [McpServerTool(Name = "undo_weigh_in", Title = "Undo a logged weigh-in", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes, AndDoes = AiRights.Meals)]
    [Description("Takes a weigh-in that log_weigh_in logged out of the log again, when the person asks for that. If it took the place of another, that one is back. It works until they change that day's weigh-in in Gym Bro. After it the weigh-in can be logged again.")]
    public async Task<CallToolResult> UndoWeighIn([Description(WeighInText)] string weighIn, CancellationToken cancellationToken = default) =>
        Show(await AiWeighIns.UndoAsync(db, await PersonAsync(cancellationToken), caller, weighIn, signIn.Value.TodayPage, cancellationToken));

    [McpServerTool(Name = "check_weigh_in", Title = "Check a weigh-in", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["app"]}""")]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes, AndDoes = AiRights.Meals)]
    [Description("How a weigh-in stands now, for its card: whether it can still be logged, or was.")]
    public async Task<CallToolResult> CheckWeighIn([Description(WeighInText)] string weighIn, CancellationToken cancellationToken = default) =>
        Show(await AiWeighIns.LookAsync(db, await PersonAsync(cancellationToken), caller, weighIn, signIn.Value.TodayPage, cancellationToken));

    [McpServerTool(Name = "get_weight", Title = "Weight, trend and burn", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food)]
    [Description("Weigh-ins, the smoothed trend through them and its pace, the goal set now, and the energy burned a day. Judge by the trend, not by single weigh-ins. The last 28 days when no dates are given, 366 at most.")]
    public async Task<AiWeightAnswer> GetWeight(
        [Description(FromText)] string? from = null,
        [Description(ToText)] string? to = null,
        CancellationToken cancellationToken = default)
    {
        var person = await PersonAsync(cancellationToken);
        return await AiWeight.ReadAsync(db, person, Days(person, from, to, 28, AiLimits.WeightDays), cancellationToken);
    }

    [McpServerTool(Name = "get_workouts", Title = "Workouts", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Training)]
    [Description("Workouts done and skipped: each exercise with its sets and top set, time, volume, how hard it felt, and the plan it came from. Sets leave warm-ups out, and a drop set counts for less than a full one. The last 7 days when no dates are given, 92 at most.")]
    public async Task<AiWorkoutsAnswer> GetWorkouts(
        [Description(FromText)] string? from = null,
        [Description(ToText)] string? to = null,
        [Description("List every set instead of the top set. 31 days at most.")] bool withSets = false,
        CancellationToken cancellationToken = default)
    {
        var person = await PersonAsync(cancellationToken);
        var days = Days(person, from, to, 7, withSets ? AiLimits.SetDays : AiLimits.WorkoutDays);
        return await AiWorkouts.ReadAsync(db, person, days, withSets, caller.MaySee(AiRights.Notes), cancellationToken);
    }

    [McpServerTool(Name = "get_plan", Title = "Training plans", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Training)]
    [Description("The training plans running now: their days, where they are in the block, what comes next, and each workout's exercises with the sets for the week the next workout is in. A plan's workouts come in turn, not on fixed days. These are the plan's own sets. For what to do today or next, with everything the app changes on the day, call get_next_workout. `toChangeIt` says how the person changes a plan and keeps it, and what they'd lose. `newPlansStartFrom` is what the app already knows for a new plan. A life event called Not 100% means ill or run down.")]
    public async Task<AiPlansAnswer> GetPlan(CancellationToken cancellationToken = default) =>
        await AiPlans.ReadAsync(db, await WithPlansAsync(cancellationToken), clock, caller.MaySee(AiRights.Notes), cancellationToken);

    [McpServerTool(Name = "draft_plan", Title = "Draft a plan", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = $$"""{"resourceUri":"{{AiCards.Plan}}"}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Drafts a Gym or Hybrid plan with the app's own rules, for when the person wants a new plan or a different one. Drafting saves nothing. The person sees the draft on a card with every workout on it: say what stands out and don't repeat it all. Where a chat can't show cards, tell them the workouts and what changes yourself. Before the first draft, call get_plan to see what the app already knows, then ask which days suit them and whether anything hurts right now, and say that someone with a heart condition should check with a doctor first. Don't fill those in yourself. Every call starts from nothing: to change a draft, call again with everything said so far and the change. The app picks the exercises, the sets and the split, so don't write a plan of your own and don't change the draft's numbers. Swap an exercise only when they ask for it, and call get_swaps first when they don't say for what. `worthKnowing` has what couldn't be swapped: say so. `setsAWeek` compares with the plan it takes over from. It can't make a Cardio or Mobility plan: the person does that in Gym Bro, in Train.")]
    public async Task<CallToolResult> DraftPlan(
        [Description("The days they train, like Monday. Ask them.")] string[] days,
        [Description("What hurts or needs care, from: shoulders, elbows, wrists, lower back, hips, knees, ankles. Ask them, and pass an empty list when nothing does. It adds to what the app has.")] string[] goEasyOn,
        [Description("Areas the app has to go easy on that they say are fine again.")] string[]? fineAgain = null,
        [Description("The longest a workout may take, in minutes, in steps of 5.")] int? minutes = null,
        [Description("muscle, strength, fitness or Hyrox. The running plan's when left out.")] string? goal = null,
        [Description("How much they have lifted before: new, some or experienced. What the app has when left out.")] string? experience = null,
        [Description("What they train with, from: full gym, home gym, dumbbells, kettlebells, body weight. What the app has when left out.")] string[]? equipment = null,
        [Description("What to bring up first, from the muscles: chest, back, traps, shoulders, biceps, triceps, forearms, abs, quads, hamstrings, glutes, calves, lower back; or from the bigger parts: arms, legs, core, upper body, lower body, front of body, back of body. An empty list treats every muscle alike. What the app has when left out.")] string[]? growFirst = null,
        [Description("Exercises to swap for others the person asked for. The new one keeps the sets, the reps and the rest. Pass every swap agreed so far, in the order they were asked for.")] AiSwapAsk[]? swaps = null,
        CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanDrafts.MakeAsync(
            db,
            await WithPlansAsync(cancellationToken),
            new AiDraftAsk(days, goEasyOn, fineAgain, minutes, goal, experience, equipment, growFirst, swaps),
            caller,
            signIn.Value.TrainPage,
            cancellationToken));

    [McpServerTool(Name = "get_swaps", Title = "What fits instead", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Training)]
    [Description("What an exercise can be swapped for, as Swap in the app offers it: the same movement first, then the same main muscle, on the plan's equipment and clear of what to go easy on. It changes nothing. Use it when an exercise is too hard, hurts or bores them and they don't say what they want instead. `alreadyIn` names the workouts that have it already. Offer the few that suit what they said and let them pick. When something hurts, say to have it looked at if it hurts outside training too. A swap for today only is done during the workout, in Gym Bro.")]
    public async Task<AiSwapsAnswer> GetSwaps(
        [Description("The exercise to swap, by its name or a few words of it.")] string exercise,
        [Description("What hurts or needs care right now, from: shoulders, elbows, wrists, lower back, hips, knees, ankles. It adds to what the plan has.")] string[]? goEasyOn = null,
        [Description("A draft's id from draft_plan, for a swap in that draft. Leave it out for the plan running now.")] string? draft = null,
        CancellationToken cancellationToken = default) =>
        await AiSwaps.ReadAsync(db, await WithPlansAsync(cancellationToken), caller, exercise, goEasyOn ?? [], draft, cancellationToken);

    [McpServerTool(Name = "save_plan", Title = "Save a plan", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Saves a draft from draft_plan as the person's plan in Gym Bro. Call it only after they saw the draft and said yes to saving it. It takes over from the running plan of its kind, which moves to Past plans. Only the newest draft can be saved, and only while nothing it was made from has changed in Gym Bro. `state` says how it stands after this: `saved`, or why it isn't, in `says`. undo_plan takes it back while `canUndo` is true.")]
    public async Task<CallToolResult> SavePlan([Description(DraftText)] string draft, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSaves.SaveAsync(db, await WithPlansAsync(cancellationToken), caller, draft, clock.GetUtcNow(), cancellationToken));

    [McpServerTool(Name = "undo_plan", Title = "Undo a saved plan", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Takes back a plan that save_plan saved, when the person asks for that. The plan it took over from runs again, and Your training is as it was. It works until a workout of the plan is done or the plan is changed in Gym Bro. After it the draft can be saved again.")]
    public async Task<CallToolResult> UndoPlan([Description(DraftText)] string draft, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSaves.UndoAsync(db, await WithPlansAsync(cancellationToken), caller, draft, cancellationToken));

    [McpServerTool(Name = "check_plan", Title = "Check a draft", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("How a draft stands now, for its card: whether it can still be saved, or was.")]
    public async Task<CallToolResult> CheckPlan([Description(DraftText)] string draft, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSaves.LookAsync(db, await WithPlansAsync(cancellationToken), caller, draft, cancellationToken));

    [McpServerTool(Name = "prepare_swap", Title = "Prepare a swap", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = $$"""{"resourceUri":"{{AiCards.Swap}}"}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Prepares swapping exercises in the plan the person trains by now, from the next time each workout comes up. It saves nothing. The person sees the change on a card. Where a chat can't show cards, tell them each workout, the day it's from, what comes in for what, and the sets. Use it only when they asked for the swap and said what they want instead; when they don't know, call get_swaps first. `sets` is an ordinary week's, so this week's can differ. `worthKnowing` has what couldn't be swapped and what to watch: say it. For one day only, don't call this: they start that workout in Gym Bro and swap it there, and the plan stays as it is. For a draft that isn't saved, call draft_plan again instead.")]
    public async Task<CallToolResult> PrepareSwap(
        [Description("The swaps, in the order they were asked for. A new change takes the place of one that isn't saved, so pass every swap they still want that isn't saved yet.")] AiSwapAsk[] swaps,
        [Description("What hurts or needs care right now, from: shoulders, elbows, wrists, lower back, hips, knees, ankles. It adds to what the plan has.")] string[]? goEasyOn = null,
        CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSwaps.PrepareAsync(
            db, await PersonAsync(cancellationToken), caller, swaps, goEasyOn ?? [], clock, signIn.Value.TrainPage, cancellationToken));

    [McpServerTool(Name = "save_swap", Title = "Save a swap", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Saves a change from prepare_swap in the person's plan in Gym Bro. Call it only after they saw what changes and said yes to saving it. What they logged stays. Only the newest change can be saved, and only while the plan is still as it was. `state` says how it stands after this: `saved`, or why it isn't, in `says`. undo_swap takes it back.")]
    public async Task<CallToolResult> SaveSwap([Description(ChangeText)] string change, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSwaps.SaveAsync(db, await PersonAsync(cancellationToken), caller, change, clock, cancellationToken));

    [McpServerTool(Name = "undo_swap", Title = "Undo a saved swap", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model","app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Takes back a change that save_swap saved, when the person asks for that. The plan is as it was before it. It works until one of the changed workouts is done or the plan is changed again. After it the change can be saved again.")]
    public async Task<CallToolResult> UndoSwap([Description(ChangeText)] string change, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSwaps.UndoAsync(db, await PersonAsync(cancellationToken), caller, change, clock, cancellationToken));

    [McpServerTool(Name = "check_swap", Title = "Check a swap", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["app"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("How a change to the plan stands now, for its card: whether it can still be saved, or was.")]
    public async Task<CallToolResult> CheckSwap([Description(ChangeText)] string change, CancellationToken cancellationToken = default) =>
        AiCards.Show(await AiPlanSwaps.LookAsync(db, await PersonAsync(cancellationToken), caller, change, clock, cancellationToken));

    [McpServerTool(Name = "get_next_workout", Title = "Next workout", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Training)]
    [Description("What to train today or next, as Train shows it: the next workout of each plan in use, the soonest first. Each exercise has today's sets, the weight and reps to try, set by set, and what was done last time. `why` says what the app changed on the day. A number that starts with `planned` is the plan's own, and is only there when today's differs. `notToday` lists what the plan has in this workout and today leaves out. `alreadyToday` says today's was already done or skipped, so this is the one after it. Warm-up and cool-down moves aren't listed, and a workout logged offline counts once the phone is online again. Not 100% means ill or run down.")]
    public async Task<AiNextWorkoutsAnswer> GetNextWorkout(CancellationToken cancellationToken = default) =>
        await AiNextWorkouts.ReadAsync(db, await PersonAsync(cancellationToken), clock, caller.MaySee(AiRights.Notes), cancellationToken);

    [McpServerTool(Name = "get_strength", Title = "Strength", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Training)]
    [Description("How strong the person is getting, as Progress shows it. Without `exercise`: how every lift is going, the most done first, and the sets a week each muscle gets next to the aim. With `exercise`: that lift's estimated max, its best, the last weeks, how it's going and since when, what's being tried and what else could be. A muscle marked `leftBehind` is the one to look at; the others are fine, even under the aim. An estimated max is worked out from sets, so it's an estimate, not a lift that was done. With food and weight switched off it can't see a cut, which may be why a lift is flat. The person picks what to try in the app, on the lift's page.")]
    public async Task<AiAnswer> GetStrength(
        [Description("An exercise's name, as this tool or get_workouts gives it. Leave it out for every lift.")] string? exercise = null,
        CancellationToken cancellationToken = default) =>
        await AiStrength.ReadAsync(db, await PersonAsync(cancellationToken), exercise, clock, caller.MaySee(AiRights.Food), cancellationToken);

    [McpServerTool(Name = "get_log_overview", Title = "What's in your log", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes)]
    [Description("What there is to talk about: for food, weigh-ins and workouts the first and the last day, how many days have one, the last 28 days, and the longest gap. Also whether the burn is measured, and how many plans and life events there are. A fasting day counts as logged. Use it for \"what do you have on me\", and before judging a longer time, to see if enough is logged. `notInGymBro` is what the app never keeps.")]
    public async Task<AiLogAnswer> GetLogOverview(CancellationToken cancellationToken = default) =>
        await AiLog.ReadAsync(db, await PersonAsync(cancellationToken), caller, cancellationToken);

    [McpServerTool(Name = "how_it_works", Title = "How Gym Bro works", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes)]
    [Description("How Gym Bro works something out, in hints: what goes in, what moves it, what doesn't count, and who decides. Use it for any \"how\" or \"why\" about the app's numbers and suggestions instead of guessing. It holds nothing about the person. Topics: " + AiHow.Topics + ".")]
    public object HowItWorks([Description("One of the topics. Leave it out for the list.")] string? topic = null) => AiHow.Read(topic);

    [McpServerTool(Name = AiQuestion.LogMeal, Title = "Ask to log a meal", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model"]}""")]
    [Sees(AiRights.Food, AndDoes = AiRights.Meals)]
    [Description("Asks the person whether to log a meal from prepare_meal. Their app asks them, in a window of its own, and it happens only when they agree there. You don't see the question and can't answer it. Tell them what's in it first. `state` says how it stands after this. `says` has why it isn't `logged`, or what to check with them when it is, like a food their log had already: say it. Without a `state`, the answer says what they said, and nothing was changed.")]
    public async Task<CallToolResult> AskToLogMeal(
        RequestContext<CallToolRequestParams> call,
        [Description(MealText)] string meal,
        [Description(AskUndoText)] bool undo = false,
        CancellationToken cancellationToken = default)
    {
        var now = await AiMeals.LookAsync(db, await PersonAsync(cancellationToken), caller, meal, signIn.Value.LogPage, cancellationToken);
        return await AskAsync(call, AiMeals.Question(now, undo), AiCards.Show(now), undo ? "undo_meal" : "log_meal",
            () => undo ? UndoMeal(meal, cancellationToken) : LogMeal(meal, cancellationToken: cancellationToken));
    }

    [McpServerTool(Name = AiQuestion.LogWeighIn, Title = "Ask to log a weigh-in", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model"]}""")]
    [Sees(AiRights.Food, AiRights.Training, AiRights.Notes, AndDoes = AiRights.Meals)]
    [Description("Asks the person whether to log a weigh-in from prepare_weigh_in. Their app asks them, in a window of its own, and it happens only when they agree there. You don't see the question and can't answer it. Tell them the weight and the day first. What `asks` holds is in the question too. `state` says how it stands after this: `logged`, or why it isn't, in `says`. Without a `state`, the answer says what they said, and nothing was changed.")]
    public async Task<CallToolResult> AskToLogWeighIn(
        RequestContext<CallToolRequestParams> call,
        [Description(WeighInText)] string weighIn,
        [Description(AskUndoText)] bool undo = false,
        CancellationToken cancellationToken = default)
    {
        var now = await AiWeighIns.LookAsync(db, await PersonAsync(cancellationToken), caller, weighIn, signIn.Value.TodayPage, cancellationToken);
        return await AskAsync(call, AiWeighIns.Question(now, undo), Show(now), undo ? "undo_weigh_in" : "log_weigh_in",
            () => undo ? UndoWeighIn(weighIn, cancellationToken) : LogWeighIn(weighIn, sure: now.Asks is not null, cancellationToken));
    }

    [McpServerTool(Name = AiQuestion.SavePlan, Title = "Ask to save a plan", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Asks the person whether to save a draft from draft_plan as their plan in Gym Bro. Their app asks them, in a window of its own, and it happens only when they agree there. You don't see the question and can't answer it. Show them the draft first. `state` says how it stands after this: `saved`, or why it isn't, in `says`. It can be undone while `canUndo` is true. Without a `state`, the answer says what they said, and nothing was changed.")]
    public async Task<CallToolResult> AskToSavePlan(
        RequestContext<CallToolRequestParams> call,
        [Description(DraftText)] string draft,
        [Description(AskUndoText)] bool undo = false,
        CancellationToken cancellationToken = default)
    {
        var (now, question) = await AiPlanSaves.QuestionAsync(db, await WithPlansAsync(cancellationToken), caller, draft, undo, cancellationToken);
        return await AskAsync(call, question, AiCards.Show(now), undo ? "undo_plan" : "save_plan",
            () => undo ? UndoPlan(draft, cancellationToken) : SavePlan(draft, cancellationToken));
    }

    [McpServerTool(Name = AiQuestion.SaveSwap, Title = "Ask to save a swap", ReadOnly = false, Destructive = false, Idempotent = true, OpenWorld = false)]
    [McpMeta("ui", JsonValue = """{"visibility":["model"]}""")]
    [Sees(AiRights.Training, AndDoes = AiRights.Plans)]
    [Description("Asks the person whether to save a change from prepare_swap in their plan in Gym Bro. Their app asks them, in a window of its own, and it happens only when they agree there. You don't see the question and can't answer it. Tell them what changes first. `state` says how it stands after this: `saved`, or why it isn't, in `says`. It can be undone while `canUndo` is true. Without a `state`, the answer says what they said, and nothing was changed.")]
    public async Task<CallToolResult> AskToSaveSwap(
        RequestContext<CallToolRequestParams> call,
        [Description(ChangeText)] string change,
        [Description(AskUndoText)] bool undo = false,
        CancellationToken cancellationToken = default)
    {
        var (now, question) = await AiPlanSwaps.QuestionAsync(db, await PersonAsync(cancellationToken), caller, change, undo, clock, cancellationToken);
        return await AskAsync(call, question, AiCards.Show(now), undo ? "undo_swap" : "save_swap",
            () => undo ? UndoSwap(change, cancellationToken) : SaveSwap(change, cancellationToken));
    }

    /// <summary>Asks the person, and on their yes does what <paramref name="tool"/> does, as if that was called.</summary>
    private Task<CallToolResult> AskAsync(RequestContext<CallToolRequestParams> call, string? question, CallToolResult standing, string tool, Func<Task<CallToolResult>> yes) =>
        AiQuestion.AskAsync(call, question, standing, () =>
        {
            // It reads the rows anew: what was read for the question may have changed since.
            db.ChangeTracker.Clear();
            caller.GoesOnAs(tool);
            return yes();
        });

    /// <summary>The graph is for the card alone.</summary>
    private static CallToolResult Show(AiWeighInAnswer answer) => AiCards.Show(answer with { Graph = null }, answer);

    private Task<AiPerson> PersonAsync(CancellationToken cancellationToken) => AiPerson.ReadAsync(db, caller.UserId, clock, cancellationToken);

    /// <summary>The person, for a tool that reads the running plans itself: as when Train opens, a stuck lift whose stand-in's weeks are over is back in them first.</summary>
    private async Task<AiPerson> WithPlansAsync(CancellationToken cancellationToken)
    {
        await LiftTryEndpoints.ReturnSwapsAsync(db, caller.UserId, clock, cancellationToken);
        return await PersonAsync(cancellationToken);
    }

    /// <summary>The first day of the week a question is about, once it's one the tools can show.</summary>
    private DateOnly WeekOf(AiPerson person, string? weekOf, bool withTheOneBefore = false)
    {
        var numbers = TrainingNumbers.Current;
        var start = numbers.WeekStart(AiDays.Date(weekOf, "weekOf") ?? person.Today);
        if (start > person.Today)
        {
            throw new McpException($"That week hasn't started. Today is {person.Today:yyyy-MM-dd}.");
        }

        var first = numbers.WeekStart(person.Today).AddDays(-7 * AiLimits.WeeksBack);
        if (start < first)
        {
            throw new McpException($"The oldest week this can show starts on {first:yyyy-MM-dd}.");
        }

        caller.LookedAt(withTheOneBefore ? start.AddDays(-7) : start, start.AddDays(6) < person.Today ? start.AddDays(6) : person.Today);
        return start;
    }

    private AiDays Days(AiPerson person, string? from, string? to, int usual, int most)
    {
        var days = AiDays.Read(from, to, person.Today, usual, most);
        caller.LookedAt(days.From, days.To);
        return days;
    }
}
