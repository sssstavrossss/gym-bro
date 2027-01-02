using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using GymBro.Api.Ai;
using ModelContextProtocol.Server;

namespace GymBro.Api.Tests;

/// <summary>The skills of the Claude plugin (README → Connected AIs → The plugin for Claude), which ship apart from the server they call.</summary>
public sealed class PluginSkillTests
{
    private static readonly string Plugin = Path.Combine(AppContext.BaseDirectory, "Plugin");

    private static readonly string[] Names = [.. Directory.GetDirectories(Path.Combine(Plugin, "skills")).Select(folder => Path.GetFileName(folder)).Order()];

    public static TheoryData<string> Skills => [.. Names];

    [Fact]
    public void There_are_six()
    {
        Assert.Equal(["eat", "log", "plan", "progress", "train", "week"], Names);
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(Plugin, ".claude-plugin", "plugin.json")));
        Assert.Equal("gym-bro", manifest.RootElement.GetProperty("name").GetString());
    }

    /// <summary>A key Claude doesn't know, a name that isn't the folder's or a longer description, and the skill doesn't load.</summary>
    [Theory]
    [MemberData(nameof(Skills))]
    public void A_skill_loads_in_every_Claude_app(string skill)
    {
        var head = Regex.Match(Read(skill), @"\A---\nname: (?<name>.+)\ndescription: (?<description>.+)\n---\n\n");
        Assert.True(head.Success, "only a name and a description, each on one line");
        Assert.Equal(skill, head.Groups["name"].Value);
        var description = head.Groups["description"].Value;
        Assert.InRange(description.Length, 1, 1024);
        Assert.DoesNotContain(": ", description);
    }

    /// <summary>Saving is the person's tap or their yes, and the server says how. So a skill names no tool that saves.</summary>
    [Theory]
    [MemberData(nameof(Skills))]
    public void A_skill_calls_tools_that_exist_and_save_nothing(string skill)
    {
        var reading = typeof(AiTools).GetMethods()
            .Select(method => method.GetCustomAttribute<McpServerToolAttribute>())
            .Where(tool => tool is { ReadOnly: true })
            .Select(tool => tool!.Name!);
        var named = Regex.Matches(Read(skill), "[a-z]+(_[a-z]+)+").Select(match => match.Value).Distinct().ToList();
        Assert.NotEmpty(named);
        Assert.Empty(named.Except(reading));
    }

    [Theory]
    [MemberData(nameof(Skills))]
    public void A_skill_gives_hints_and_never_a_number(string skill)
    {
        var text = Regex.Replace(Read(skill), @"(?m)^\d\. ", "").Replace("three meals", "meals");
        Assert.DoesNotMatch("[0-9%]", text);
        Assert.DoesNotMatch(ConnectedAiTests.NumberInWords, text);
    }

    [Fact]
    public void All_of_them_talk_the_same_way() =>
        Assert.Single(Names.Select(Read).Select(text => text[text.IndexOf("## How to talk", StringComparison.Ordinal)..]).Distinct());

    /// <summary>The repo is public. tools/claude-plugin/pack.sh puts the address in.</summary>
    [Fact]
    public void Nothing_in_it_says_where_Gym_Bro_is() =>
        Assert.All(Directory.GetFiles(Plugin, "*", SearchOption.AllDirectories), file =>
        {
            Assert.NotEqual(".mcp.json", Path.GetFileName(file));
            Assert.DoesNotContain("://", File.ReadAllText(file));
        });

    private static string Read(string skill) => File.ReadAllText(Path.Combine(Plugin, "skills", skill, "SKILL.md")).ReplaceLineEndings("\n");
}
