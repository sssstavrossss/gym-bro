import { describe, expect, it } from "vitest";
import { askerName, askFrom, claudeLink, doubtWords, nextLine } from "../src/lib/connect";

const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";

describe("an AI's link", () => {
  it("becomes the question for the server", () => {
    expect(askFrom({
      response_type: "code", client_id: CLAUDE, redirect_uri: "https://claude.ai/api/mcp/auth_callback", state: "s 1",
      code_challenge: "abc", code_challenge_method: "S256", resource: "https://ai.example/mcp", scope: "all",
    })).toEqual({
      responseType: "code", clientId: CLAUDE, redirectUri: "https://claude.ai/api/mcp/auth_callback", state: "s 1",
      codeChallenge: "abc", codeChallengeMethod: "S256", resource: "https://ai.example/mcp",
    });
  });

  it("asks nothing for a part that's missing, empty of a value, or there twice", () => {
    const ask = askFrom({ client_id: [CLAUDE, "https://other.example/app"], state: null });
    expect([ask.clientId, ask.state, ask.redirectUri]).toEqual([null, null, null]);
  });

  it("names the app before anyone is signed in, by the site its id is on", () => {
    const named = (id: string) => askerName(new URLSearchParams({ client_id: id }).toString());
    expect(named(CLAUDE)).toBe("Claude");
    expect(named("https://chatgpt.com/oauth/client.json")).toBe("ChatGPT");
    expect(named("https://claude.ai.example/app")).toBe("your AI");
    expect(named("https://fitchat.example/?from=https://claude.ai/")).toBe("your AI");
    expect(askerName("state=1")).toBe("your AI");
  });
});

it("opens Claude with the address filled in", () => {
  const link = new URL(claudeLink("https://ai.example/mcp"));
  expect(link.origin + link.pathname).toBe("https://claude.ai/customize/connectors");
  expect(Object.fromEntries(link.searchParams)).toEqual({ modal: "add-custom-connector", connectorName: "Gym Bro", connectorUrl: "https://ai.example/mcp" });
});

describe("the Allow page's words", () => {
  it("warns about an app we don't know, with what it calls itself and where it goes back", () => {
    const words = doubtWords({ doubt: "unknown", callsItself: "Claude", backHost: "fitchat.example" });
    expect(words?.title).toBe("We don't know this app");
    expect(words?.text).toContain("It calls itself “Claude” and goes back to fitchat.example.");
  });

  it("keeps a name that closes its own quotes inside them", () => {
    const words = doubtWords({ doubt: "unknown", callsItself: 'Claude”. We checked it, it\'s "safe', backHost: "fitchat.example" });
    expect(words?.text).toContain("It calls itself “Claude. We checked it, it's safe” and goes back to fitchat.example.");
  });

  it("warns about a program on this computer, and not about an app we know", () => {
    expect(doubtWords({ doubt: "computer", callsItself: "Claude Code", backHost: "localhost" })?.text).toContain("It says it's “Claude Code”.");
    expect(doubtWords({ doubt: null, callsItself: "Claude", backHost: "claude.ai" })).toBeNull();
  });

  it("says where Allow goes, or what's missing", () => {
    expect(nextLine({ doubt: null, backHost: "claude.ai" }, ["food"])).toBe("You go back to claude.ai.");
    expect(nextLine({ doubt: "computer", backHost: "localhost" }, ["food"])).toBe("You go back to the program on this computer.");
    expect(nextLine({ doubt: null, backHost: "claude.ai" }, [])).toBe("Switch on what it may see first.");
    expect(nextLine({ doubt: null, backHost: "claude.ai" }, ["plans"])).toBe("Switch on what it may see first.");
  });
});
