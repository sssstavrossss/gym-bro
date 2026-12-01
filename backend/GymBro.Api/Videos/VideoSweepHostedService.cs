namespace GymBro.Api.Videos;

/// <summary>Deletes video lists past <see cref="ExerciseVideos.KeepFor"/> every six hours, opened or not.</summary>
public sealed class VideoSweepHostedService(IServiceScopeFactory scopes, TimeProvider clock, ILogger<VideoSweepHostedService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var deleted = await scope.ServiceProvider.GetRequiredService<ExerciseVideos>().DeleteExpiredAsync(stoppingToken);
                if (deleted > 0)
                {
                    logger.LogInformation("Deleted {Count} expired how-to video lists.", deleted);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Sweeping expired how-to videos failed.");
            }

            try
            {
                await Task.Delay(TimeSpan.FromHours(6), clock, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }
}
