namespace GymBro.Api.Data;

/// <summary>
/// The how-to videos YouTube found for one library exercise, kept for everyone (no user column: the search sends
/// only the exercise's name, and every person gets the same list). <see cref="Videos"/> is JSON, best first. A list
/// is kept <see cref="Videos.ExerciseVideos.KeepFor"/> at most, as YouTube's terms ask, then fetched again or deleted.
/// An empty list is kept too, so an exercise YouTube has nothing for isn't searched again every time it opens.
/// </summary>
public sealed class ExerciseVideoList
{
    public string ExerciseId { get; set; } = "";

    public DateTimeOffset FetchedAt { get; set; }

    public string Videos { get; set; } = "[]";
}
