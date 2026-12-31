using GymBro.Api.Data;
using ModelContextProtocol;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace GymBro.Api.Ai;

/// <summary>
/// Every tool call goes through here (README → Connected AIs): it reads who is asking, refuses a tool whose rights
/// are off, and keeps what was looked at. A refusal is an answer the AI can pass on, not a broken call.
/// </summary>
public static class AiGate
{
    public static McpRequestHandler<CallToolRequestParams, CallToolResult> Filter(McpRequestHandler<CallToolRequestParams, CallToolResult> next) =>
        async (context, cancellationToken) =>
        {
            if (context.MatchedPrimitive is not McpServerTool tool)
            {
                return await next(context, cancellationToken);
            }

            var services = context.Services ?? throw new InvalidOperationException("A tool call needs its request's services.");
            var caller = services.GetRequiredService<AiCaller>();
            caller.SignIn(context.User ?? throw new InvalidOperationException("A tool call needs a signed-in AI."));
            var needs = RightsOf(tool);
            if (!needs.Any(caller.MaySee))
            {
                return Refuse(AiRights.TurnedOff(needs));
            }

            using var turn = await services.GetRequiredService<AiTurns>().TakeAsync(caller.UserId, cancellationToken);
            if (!turn.IsAcquired)
            {
                return Refuse(AiTurns.TooMany);
            }

            CallToolResult result;
            try
            {
                result = await next(context, cancellationToken);
            }
            catch (McpException refusal) when (refusal is not McpProtocolException)
            {
                return Refuse(refusal.Message);
            }

            await AiConnections.RecordAsync(
                services.GetRequiredService<AppDbContext>(),
                new AiCall
                {
                    Id = Guid.NewGuid(),
                    ConnectionId = caller.ConnectionId,
                    At = services.GetRequiredService<TimeProvider>().GetUtcNow(),
                    Tool = tool.ProtocolTool.Name,
                    FromDate = caller.From,
                    ToDate = caller.To,
                },
                cancellationToken);
            return result;
        };

    /// <summary>The rights a tool declares with <see cref="SeesAttribute"/>. One that declares none can't run.</summary>
    public static IReadOnlyList<string> RightsOf(McpServerTool tool) =>
        tool.Metadata.OfType<SeesAttribute>().SingleOrDefault()?.AnyOf
        ?? throw new InvalidOperationException($"{tool.ProtocolTool.Name} doesn't say what it sees.");

    private static CallToolResult Refuse(string message) => new() { IsError = true, Content = [new TextContentBlock { Text = message }] };
}
