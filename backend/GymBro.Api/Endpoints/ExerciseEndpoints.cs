using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using GymBro.Api.Videos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;

namespace GymBro.Api.Endpoints;

public sealed class ExerciseMatchRequest
{
    public List<string?>? Names { get; set; }
}

/// <summary>The exercise library. It is the same for everyone, so it needs a signed-in caller but no per-user query.</summary>
public static class ExerciseEndpoints
{
    public const string UnknownExercise = "That exercise is not known.";

    public static RouteGroupBuilder MapExercises(this RouteGroupBuilder api)
    {
        api.MapGet("/exercises", List);
        api.MapGet("/exercises/{id}", Detail);
        api.MapGet("/exercises/{id}/swaps", SwapsFor);
        api.MapGet("/exercises/{id}/videos", VideosFor);
        api.MapPost("/exercises/match", Match);
        return api;
    }

    /// <summary>
    /// The library exercise for each name from another app's export (<see cref="ExerciseMatcher"/>), or null where
    /// the person has to pick.
    /// </summary>
    private static IResult Match(ClaimsPrincipal principal, ExerciseMatchRequest body)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var names = body.Names ?? [];
        if (names.Count > ExerciseMatcher.MaxNames)
        {
            return ApiResults.Error(ExerciseMatcher.TooManyNames);
        }

        return Results.Ok(new
        {
            matches = names.Select(name => new
            {
                name,
                exerciseId = name?.Length > ExerciseMatcher.MaxNameLength ? null : ExerciseMatcher.Match(name),
            }),
        });
    }

    /// <summary>
    /// Every exercise without its instructions, for browsing and search on the phone. The list only changes with a
    /// deploy, so it carries the library's version as an ETag and answers a matching If-None-Match with 304.
    /// </summary>
    private static IResult List(ClaimsPrincipal principal, HttpContext http)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var library = ExerciseCatalog.Current;
        var etag = $"\"{library.Version}\"";
        http.Response.Headers.ETag = etag;
        http.Response.Headers.CacheControl = "private, no-cache";
        if (http.Request.Headers[HeaderNames.IfNoneMatch].Any(value => value == etag))
        {
            return Results.StatusCode(StatusCodes.Status304NotModified);
        }

        return Results.Ok(new
        {
            version = library.Version,
            photos = ExerciseCatalog.PhotoBase,
            exercises = library.All.Select(item => new
            {
                item.Id,
                item.Name,
                item.Category,
                item.Equipment,
                item.Level,
                item.Mechanic,
                item.Force,
                item.Measure,
                item.PrimaryMuscles,
                item.SecondaryMuscles,
                item.Images,
            }),
        });
    }

    /// <summary>One exercise in full: the steps, its key points, and where it came from.</summary>
    private static IResult Detail(ClaimsPrincipal principal, string id)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (ExerciseCatalog.Current.Find(id) is not { } item)
        {
            return ApiResults.Error(UnknownExercise, StatusCodes.Status404NotFound);
        }

        return Results.Ok(new
        {
            item.Id,
            item.Name,
            item.Category,
            item.Equipment,
            item.Level,
            item.Mechanic,
            item.Force,
            item.Measure,
            item.PrimaryMuscles,
            item.SecondaryMuscles,
            item.Instructions,
            keyPoints = ExerciseKeyPoints.For(item.Id),
            item.Images,
            photos = item.Images > 0 ? ExerciseCatalog.PhotoBase : null,
            item.Source,
            licence = item.Source == ExerciseCatalog.FreeExerciseDb ? "Unlicense (public domain)" : "Gym Bro",
        });
    }

    /// <summary>
    /// How-to videos for an exercise, from YouTube, kept for everyone up to 30 days (<see cref="ExerciseVideos"/>).
    /// "available" is false when they can't be had (no key, YouTube out of quota or down): the card shows its search
    /// link alone.
    /// </summary>
    private static async Task<IResult> VideosFor(ClaimsPrincipal principal, string id, ExerciseVideos videos, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (ExerciseCatalog.Current.Find(id) is not { } item)
        {
            return ApiResults.Error(UnknownExercise, StatusCodes.Status404NotFound);
        }

        var answer = await videos.ForAsync(item.Id, item.Name, Caller.Id(principal), cancellationToken);
        return Results.Ok(new { available = answer.Available, videos = answer.Videos });
    }

    /// <summary>
    /// What an exercise can be swapped for in a workout: the same movement first, then the same main muscle. With a
    /// plan, only what its equipment allows and nothing that loads its go-easy areas (<see cref="Swaps"/>).
    /// </summary>
    private static async Task<IResult> SwapsFor(ClaimsPrincipal principal, string id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var library = ExerciseCatalog.Current;
        if (library.Find(id) is not { } item)
        {
            return ApiResults.Error(UnknownExercise, StatusCodes.Status404NotFound);
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.AsNoTracking().Active()
            .Where(row => row.UserId == userId)
            .Select(row => new { row.Equipment, row.GoEasy })
            .FirstOrDefaultAsync(cancellationToken);
        var kit = plan is null ? null : EquipmentPresets.KitOf(plan.Equipment);
        return Results.Ok(new
        {
            exerciseId = item.Id,
            planKit = plan is not null,
            options = Swaps.For(item, library, kit, plan?.GoEasy ?? []),
        });
    }
}
