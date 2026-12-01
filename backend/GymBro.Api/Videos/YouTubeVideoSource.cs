using System.Net;
using System.Text.Json;
using System.Xml;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Videos;

/// <summary>
/// The YouTube Data API: a search for the exercise's name (100 quota units), then the videos found, for their length,
/// counts and whether they can be embedded (1 unit). Only the name is sent. The key goes in a header, so it never sits
/// in a logged URL.
/// </summary>
public sealed class YouTubeVideoSource(HttpClient http, IOptions<YouTubeOptions> options, ILogger<YouTubeVideoSource> logger) : IVideoSource
{
    public const string ApiUrl = "https://www.googleapis.com/youtube/v3/";

    /// <summary>Videos asked for in the search; the card keeps the first <see cref="ExerciseVideos.Kept"/> that pass.</summary>
    private const int Asked = 12;

    /// <summary>Longer than this isn't a how-to.</summary>
    private const int LongestSeconds = 30 * 60;

    public bool IsConfigured => options.Value.IsConfigured;

    public async Task<IReadOnlyList<HowToVideo>> FindAsync(string exerciseName, CancellationToken cancellationToken)
    {
        var query = Uri.EscapeDataString($"{exerciseName} exercise form");
        using var search = await GetAsync(
            $"search?part=snippet&type=video&videoEmbeddable=true&safeSearch=strict&relevanceLanguage=en&maxResults={Asked}&q={query}",
            cancellationToken);
        var ids = search.RootElement.TryGetProperty("items", out var items)
            ? items.EnumerateArray()
                .Select(item => item.TryGetProperty("id", out var id) && id.TryGetProperty("videoId", out var videoId) ? videoId.GetString() : null)
                .OfType<string>()
                .Distinct()
                .ToList()
            : [];
        if (ids.Count == 0)
        {
            return [];
        }

        using var details = await GetAsync(
            $"videos?part=snippet,contentDetails,statistics,status&id={string.Join(',', ids.Select(Uri.EscapeDataString))}",
            cancellationToken);
        var found = new Dictionary<string, HowToVideo>();
        foreach (var video in details.RootElement.TryGetProperty("items", out var list) ? list.EnumerateArray() : default)
        {
            if (Read(video) is { } read)
            {
                found[read.Id] = read;
            }
        }

        // The search's order is YouTube's "best match": it stays the first sort.
        return ids.Where(found.ContainsKey).Select(id => found[id]).Take(ExerciseVideos.Kept).ToList();
    }

    private static HowToVideo? Read(JsonElement video)
    {
        var id = Text(video, "id");
        if (id is null || !video.TryGetProperty("status", out var status) ||
            !(status.TryGetProperty("embeddable", out var embeddable) && embeddable.ValueKind == JsonValueKind.True) ||
            Text(status, "privacyStatus") != "public" ||
            !video.TryGetProperty("snippet", out var snippet) ||
            !video.TryGetProperty("contentDetails", out var content))
        {
            return null;
        }

        int seconds;
        try
        {
            seconds = (int)XmlConvert.ToTimeSpan(Text(content, "duration") ?? "").TotalSeconds;
        }
        catch (FormatException)
        {
            return null;
        }

        // Live streams and premieres say P0D.
        if (seconds <= 0 || seconds > LongestSeconds)
        {
            return null;
        }

        video.TryGetProperty("statistics", out var stats);
        var published = DateTimeOffset.TryParse(Text(snippet, "publishedAt"), out var at) ? at : DateTimeOffset.UnixEpoch;
        return new HowToVideo(
            id,
            Clip(WebUtility.HtmlDecode(Text(snippet, "title") ?? ""), 200),
            Clip(Text(snippet, "channelTitle") ?? "", 100),
            seconds,
            Count(stats, "viewCount") ?? 0,
            Count(stats, "likeCount"),
            published);
    }

    private async Task<JsonDocument> GetAsync(string path, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Add("X-Goog-Api-Key", options.Value.ApiKey);
        HttpResponseMessage response;
        try
        {
            response = await http.SendAsync(request, cancellationToken);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new VideoSourceException("YouTube could not be reached.", inner: ex);
        }

        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                var reason = Reason(body);
                logger.LogWarning("YouTube answered {Status} ({Reason}).", (int)response.StatusCode, reason);
                throw new VideoSourceException($"YouTube answered {(int)response.StatusCode}.", reason is "quotaExceeded" or "dailyLimitExceeded" or "rateLimitExceeded");
            }

            try
            {
                return JsonDocument.Parse(body);
            }
            catch (JsonException ex)
            {
                throw new VideoSourceException("YouTube's answer wasn't JSON.", inner: ex);
            }
        }
    }

    /// <summary>The reason in a Google API error, such as quotaExceeded.</summary>
    private static string? Reason(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            return document.RootElement.TryGetProperty("error", out var error) &&
                error.TryGetProperty("errors", out var errors) && errors.ValueKind == JsonValueKind.Array &&
                errors.GetArrayLength() > 0
                ? Text(errors[0], "reason")
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? Text(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static long? Count(JsonElement element, string name) =>
        long.TryParse(Text(element, name), out var count) ? count : null;

    private static string Clip(string text, int length) => text.Length <= length ? text : text[..length];
}
