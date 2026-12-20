using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class LogRevisionTests(ApiFactory factory)
{
    [Fact]
    public async Task Every_write_answers_a_higher_revision_and_a_list_holds_every_revision_up_to_its_own()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("revision-order");
        using var client = factory.AsUser(user);
        await Setup(client);
        var empty = await List(client);
        Assert.Equal(0, empty.GetProperty("revision").GetInt64());

        var added = await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-add", "40"))));
        var id = added.GetProperty("id").GetGuid();
        var edited = await Body(await client.PatchAsync($"/api/log-entries/{id}", Json("""{"kcal":50}""")));
        var deleted = await Body(await client.DeleteAsync($"/api/log-entries/{id}"));
        var again = await client.DeleteAsync($"/api/log-entries/{id}");
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        var deletedAgain = await Body(again);
        var restored = await Body(await client.PostAsync($"/api/log-entries/{id}/restore", Json("{}")));
        var copied = (await Body(await client.PostAsync("/api/log-entries/copy",
            Json($$"""{"localDate":"2026-10-24","timeZone":"UTC","items":[{"id":"{{id}}","idempotencyKey":"rev-copy"}]}"""))))
            .GetProperty("entries")[0];
        var repeated = await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-add", "40"))));

        var revisions = new[] { added, edited, deleted, restored, copied }.Select(Revision).ToList();
        Assert.Equal(revisions.Order().ToList(), revisions);
        Assert.Equal(revisions.Count, revisions.Distinct().Count());
        Assert.True(revisions[0] > 0);
        Assert.NotEqual(JsonValueKind.Null, deleted.GetProperty("deletedAt").ValueKind);
        Assert.Equal(Revision(deleted), Revision(deletedAgain));
        Assert.Equal(deleted.GetProperty("deletedAt").GetDateTimeOffset(), deletedAgain.GetProperty("deletedAt").GetDateTimeOffset());
        Assert.Equal(Revision(restored), Revision(repeated));

        var listed = await List(client);
        Assert.Equal(Revision(copied), listed.GetProperty("revision").GetInt64());
        var rows = listed.GetProperty("entries").EnumerateArray().ToDictionary(row => row.GetProperty("id").GetGuid(), Revision);
        Assert.Equal(Revision(restored), rows[id]);
        Assert.Equal(Revision(copied), rows[copied.GetProperty("id").GetGuid()]);
    }

    [Fact]
    public async Task Group_adds_answer_revisions_and_another_users_writes_leave_mine_alone()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("revision-group");
        var other = TestData.NewUser("revision-group-other");
        using var client = factory.AsUser(user);
        using var stranger = factory.AsUser(other);
        await Setup(client);
        await Setup(stranger);
        var first = await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-g1", "10"))));
        var second = await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-g2", "20"))));
        var saved = await client.PostAsync("/api/groups", Json(
            $$"""{"name":"Fictional pair","entryIds":["{{first.GetProperty("id")}}","{{second.GetProperty("id")}}"]}"""));
        var groupId = (await Body(saved)).GetProperty("id").GetGuid();
        var mine = (await List(client)).GetProperty("revision").GetInt64();

        await stranger.PostAsync("/api/log-entries", Json(Quick("rev-other", "99")));
        Assert.Equal(mine, (await List(client)).GetProperty("revision").GetInt64());

        var logged = await Body(await client.PostAsync($"/api/groups/{groupId}/log",
            Json("""{"localDate":"2026-10-24","timeZone":"UTC","idempotencyKey":"rev-group"}""")));
        var revisions = logged.GetProperty("entries").EnumerateArray().Select(Revision).Order().ToList();
        Assert.Equal([mine + 1, mine + 2], revisions);
        Assert.Equal(mine + 2, (await List(client)).GetProperty("revision").GetInt64());
    }

    [Fact]
    public async Task A_write_still_open_is_left_out_of_a_list_stamp_and_the_next_write_waits_for_it()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("revision-commit");
        using var client = factory.AsUser(user);
        await Setup(client);
        var before = Revision(await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-before", "10")))));

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var open = await db.Database.BeginTransactionAsync();
        var held = new LogEntry
        {
            Id = Guid.NewGuid(),
            UserId = user,
            LocalDate = new DateOnly(2026, 10, 24),
            LoggedAt = new DateTime(2026, 10, 24, 9, 0, 0),
            TimeZone = "UTC",
            Source = "quick",
            Name = "Fictional held bar",
            Amount = 1,
            Unit = "serving",
            Kcal = 30,
            IdempotencyKey = "rev-held",
        };
        db.LogEntries.Add(held);
        await db.SaveChangesAsync();
        Assert.Equal(before + 1, held.Revision);

        var during = await List(client);
        Assert.Equal(before, during.GetProperty("revision").GetInt64());
        Assert.DoesNotContain(during.GetProperty("entries").EnumerateArray(), row => row.GetProperty("id").GetGuid() == held.Id);

        var waiting = client.PostAsync("/api/log-entries", Json(Quick("rev-after", "20")));
        await Task.Delay(500);
        Assert.False(waiting.IsCompleted);
        await open.CommitAsync();
        Assert.Equal(before + 2, Revision(await Body(await waiting)));

        var after = await List(client);
        Assert.Equal(before + 2, after.GetProperty("revision").GetInt64());
        Assert.Equal(3, after.GetProperty("entries").GetArrayLength());
    }

    [Fact]
    public async Task A_list_reads_its_revision_and_its_entries_from_one_snapshot()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("revision-snapshot");
        using var client = factory.AsUser(user);
        await Setup(client);
        var before = Revision(await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-snap-1", "10")))));

        // A write holds the entries table: the list reads the counter, then waits on the table until the write commits.
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var open = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE log_entries IN ACCESS EXCLUSIVE MODE");
        var held = new LogEntry
        {
            Id = Guid.NewGuid(),
            UserId = user,
            LocalDate = new DateOnly(2026, 10, 24),
            LoggedAt = new DateTime(2026, 10, 24, 9, 0, 0),
            TimeZone = "UTC",
            Source = "quick",
            Name = "Fictional late bar",
            Amount = 1,
            Unit = "serving",
            Kcal = 30,
            IdempotencyKey = "rev-snap-2",
        };
        db.LogEntries.Add(held);
        await db.SaveChangesAsync();

        var listing = List(client);
        await Task.Delay(500);
        Assert.False(listing.IsCompleted);
        await open.CommitAsync();
        var listed = await listing;

        Assert.Equal(before, listed.GetProperty("revision").GetInt64());
        Assert.All(listed.GetProperty("entries").EnumerateArray(), row => Assert.True(Revision(row) <= before));
        Assert.Equal(1, listed.GetProperty("entries").GetArrayLength());
    }

    [Fact]
    public async Task A_data_reset_keeps_revisions_going_up()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("revision-reset");
        using var client = factory.AsUser(user);
        await Setup(client);
        var before = Revision(await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-reset-1", "10")))));

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/reset/nutrition", new { foods = false })).StatusCode);
        var cleared = await List(client);
        Assert.Equal(0, cleared.GetProperty("entries").GetArrayLength());
        Assert.Equal(before, cleared.GetProperty("revision").GetInt64());

        var after = Revision(await Body(await client.PostAsync("/api/log-entries", Json(Quick("rev-reset-2", "10")))));
        Assert.Equal(before + 1, after);
    }

    private static long Revision(JsonElement row) => row.GetProperty("revision").GetInt64();

    private static async Task<JsonElement> Body(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static Task<JsonElement> List(HttpClient client) =>
        client.GetFromJsonAsync<JsonElement>("/api/log-entries?date=2026-10-24");

    private static async Task Setup(HttpClient client)
    {
        await TestData.PutWeighIn(client, "2026-10-24", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
    }

    private static StringContent Json(string json) => new(json, Encoding.UTF8, "application/json");

    private static string Quick(string key, string kcal) =>
        $$"""
        {"idempotencyKey":"{{key}}","localDate":"2026-10-24","timeZone":"UTC","name":"Fictional bar","kcal":{{kcal}},"protein":1,"fat":1,"carbs":1,"time":"08:00"}
        """;
}
