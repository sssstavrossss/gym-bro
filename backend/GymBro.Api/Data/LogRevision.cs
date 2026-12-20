namespace GymBro.Api.Data;

/// <summary>
/// One counter per user, which the <c>log_entries_revision</c> trigger raises by one for every food log row it
/// inserts or updates and writes into that row's <see cref="LogEntry.Revision"/>. Raising it locks this row until the
/// write commits, so a user's revisions are in commit order: once <see cref="Value"/> reads n, every row with a
/// revision up to n is committed. A day list read after it holds them all. The row stays as long as the user does, so
/// revisions never go back, also after a data reset.
/// </summary>
public sealed class LogRevision
{
    public string UserId { get; set; } = "";

    public long Value { get; set; }
}
