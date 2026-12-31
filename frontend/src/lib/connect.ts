/** An AI asking to connect by signing in (README → Connected AIs): its link, Claude's own, and the Allow page's words. */
import { seesSomething, type AiRight } from "./connectedAis";

/** The page an AI sends the browser to. */
export const CONNECT_PATH = "/connect";

/** What the link asks, as the server checks it. A part that's missing or there twice is null, so it's refused there. */
export interface AiAsk {
  responseType: string | null;
  clientId: string | null;
  redirectUri: string | null;
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  resource: string | null;
}

/** Who is asking, as the server found out. Only `name` and `backHost` are sure: `callsItself` is what the app says. */
export interface AiAsking {
  name: string;
  callsItself: string;
  backHost: string;
  /** Why to be careful: an app we don't know, or one that goes back to a program on this computer. */
  doubt: "unknown" | "computer" | null;
  account: string | null;
  rights: AiRight[];
  /** Whether this account may connect an AI this way. */
  open: boolean;
  /** Whether it has room for one more. */
  room: boolean;
  /** Takes the browser back to the app with a no. */
  back: string;
  ticket: string;
}

export function askFrom(query: Record<string, unknown>): AiAsk {
  const one = (name: string) => (typeof query[name] === "string" ? query[name] : null);
  return {
    responseType: one("response_type"),
    clientId: one("client_id"),
    redirectUri: one("redirect_uri"),
    state: one("state"),
    codeChallenge: one("code_challenge"),
    codeChallengeMethod: one("code_challenge_method"),
    resource: one("resource"),
  };
}

const KNOWN = [{ at: "https://claude.ai/", name: "Claude" }, { at: "https://chatgpt.com/", name: "ChatGPT" }];

/** The app's name before anyone is signed in, when the server can't be asked yet. An app's id is a web address. */
export function askerName(query: string): string {
  const id = new URLSearchParams(query).get("client_id") ?? "";
  return KNOWN.find((app) => id.startsWith(app.at))?.name ?? "your AI";
}

/** Opens Claude with Gym Bro's address filled in. */
export function claudeLink(address: string): string {
  const query = new URLSearchParams({ modal: "add-custom-connector", connectorName: "Gym Bro", connectorUrl: address });
  return `https://claude.ai/customize/connectors?${query}`;
}

/** What an app says its name is, quoted so that it can't read as our own words. */
function quoted(name: string): string {
  return `“${name.replace(/["“”„‟«»]/g, "")}”`;
}

/** The warning above the switches, or null for an app we know. */
export function doubtWords(asking: Pick<AiAsking, "doubt" | "callsItself" | "backHost">): { title: string; text: string } | null {
  if (asking.doubt === "unknown") {
    return {
      title: "We don't know this app",
      text: `It calls itself ${quoted(asking.callsItself)} and goes back to ${asking.backHost}. Go on only if you started this there yourself. Everything starts off.`,
    };
  }
  if (asking.doubt === "computer") {
    return {
      title: "This goes to a program on this computer",
      text: `It says it's ${quoted(asking.callsItself)}. Go on only if you started this on this computer yourself. Everything starts off.`,
    };
  }
  return null;
}

/** The line above the buttons: where Allow takes you, or what's missing. */
export function nextLine(asking: Pick<AiAsking, "doubt" | "backHost">, rights: readonly AiRight[]): string {
  if (!seesSomething(rights)) return "Switch on what it may see first.";
  return `You go back to ${asking.doubt === "computer" ? "the program on this computer" : asking.backHost}.`;
}
