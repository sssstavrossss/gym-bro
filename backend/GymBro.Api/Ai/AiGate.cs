using System.Text.Json;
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
            if (AiRights.TurnedOff(NeedsOf(tool), caller.MaySee) is { } off)
            {
                return Refuse(off);
            }

            if (NotSaid(tool, context.Params) is { Length: > 0 } missing)
            {
                return Refuse(missing);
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

    /// <summary>What a tool needs, as it declares it with <see cref="SeesAttribute"/>. One that declares nothing can't run.</summary>
    public static SeesAttribute NeedsOf(McpServerTool tool) =>
        tool.Metadata.OfType<SeesAttribute>().SingleOrDefault()
        ?? throw new InvalidOperationException($"{tool.ProtocolTool.Name} doesn't say what it sees.");

    /// <summary>What a tool has to be told and wasn't, with how to say it. The SDK's own answer names nothing, so the AI couldn't ask.</summary>
    private static string NotSaid(McpServerTool tool, CallToolRequestParams? asked)
    {
        var schema = tool.ProtocolTool.InputSchema;
        return !schema.TryGetProperty("required", out var required) ? "" : string.Join(" ", required.EnumerateArray()
            .Select(item => item.GetString()!)
            .Where(name => asked?.Arguments?.TryGetValue(name, out var said) != true || said.ValueKind == JsonValueKind.Null)
            .Select(name => $"`{name}` is missing. {schema.GetProperty("properties").GetProperty(name).GetProperty("description").GetString()}"));
    }

    private static CallToolResult Refuse(string message) => new() { IsError = true, Content = [new TextContentBlock { Text = message }] };
}
