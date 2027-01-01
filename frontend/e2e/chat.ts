import { expect, type Frame, type Page } from "@playwright/test";

/** What a chat allows a card that asks for nothing (MCP Apps, "Content Security Policy"). */
const ALLOWED = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

export interface ToolResult { structuredContent?: unknown; content: { type: "text"; text: string }[]; isError?: boolean }

/** Answers a tool a card calls, or never does (null). */
export type Answers = (tool: string, args: Record<string, unknown>) => Promise<ToolResult | null>;

interface Card {
  /** The card's page, as the server hands it out. */
  card: string;
  /** What the tool answers, first and on each later try. None, or null for a try, keeps the card waiting. */
  results: (ToolResult | null)[];
  /** What the tool was asked. */
  asked?: object;
  /** What this chat can do for a card. */
  can?: { openLinks?: object; serverTools?: object };
}

interface Chat extends Card {
  theme?: "light" | "dark";
  /** Answers the card's calls once there are no more results. */
  answers?: Answers;
  /** Gives the cards one address, as Claude does, so they can hear each other. */
  together?: boolean;
  /** The person, or the chat, won't have what a card wants to say. */
  mute?: boolean;
}

const answering = new WeakMap<Page, Answers>();

/** A chat with one card in it: the page shut in as chats do it, met over postMessage, and as high as it asks to be. */
export async function chat(page: Page, { theme = "dark", answers = async () => null, together = false, mute = false, ...card }: Chat): Promise<Frame> {
  await page.setContent(`<html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>A chat</title><body style="margin: 16px; background: ${theme === "dark" ? "#262624" : "#faf9f5"}; color-scheme: ${theme}"><main></main></body></html>`);
  if (!answering.has(page)) await page.exposeFunction("answer", (tool: string, args: Record<string, unknown>) => answering.get(page)!(tool, args));
  answering.set(page, answers);
  await page.evaluate((set) => { Object.assign(window, { heard: [], set }); }, { theme, together, mute });
  return below(page, card);
}

/** One more card in the chat that's there, under the last one. */
export async function below(page: Page, { card, results, asked = { weekOf: "2026-01-01" }, can = { openLinks: {}, serverTools: {} } }: Card): Promise<Frame> {
  await page.evaluate(({ html, results, asked, can }) => {
    const { heard, set, answer } = window as unknown as { heard: unknown[]; set: { theme: string; together: boolean; mute: boolean }; answer: (tool: string, args: object) => Promise<object | null> };
    const frame = document.createElement("iframe");
    addEventListener("message", async ({ source, data }) => {
      if (source !== frame.contentWindow) return;
      heard.push(data);
      const say = (message: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...message }, "*");
      if (data.method === "ui/initialize") {
        say({ id: data.id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "A chat", version: "1" }, hostCapabilities: can, hostContext: { theme: set.theme } } });
      } else if (data.method === "ui/notifications/initialized") {
        say({ method: "ui/notifications/tool-input", params: { arguments: asked } });
        if (results.length) say({ method: "ui/notifications/tool-result", params: results.shift() });
      } else if (data.method === "tools/call") {
        const result = results.length ? results.shift() : await answer(data.params.name, data.params.arguments);
        if (result) say({ id: data.id, result });
      } else if (data.method === "ui/message") {
        say({ id: data.id, result: set.mute ? { isError: true } : {} });
      } else if (data.method === "ui/open-link" || data.method === "ui/update-model-context") {
        say({ id: data.id, result: {} });
      } else if (data.method === "ui/notifications/size-changed") {
        frame.style.height = `${data.params.height}px`;
      }
    });
    frame.setAttribute("sandbox", set.together ? "allow-scripts allow-same-origin" : "allow-scripts");
    frame.title = "Gym Bro";
    frame.style.cssText = "display: block; width: 100%; height: 0; border: 0; margin-bottom: 16px";
    frame.srcdoc = html;
    document.querySelector("main")!.append(frame);
  }, { html: card.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${ALLOWED}">`), results, asked, can });
  return (await (await page.locator("iframe").last().elementHandle())!.contentFrame())!;
}

/** The chat says something to the card on its own, and waits until the card has heard it. */
export const say = (page: Page, message: object) =>
  page.evaluate((data) => new Promise<void>((heard) => {
    const card = document.querySelector("iframe")!.contentWindow!;
    addEventListener("message", (event) => { if (event.source === card && event.data.id === "ping") heard(); });
    card.postMessage({ jsonrpc: "2.0", ...data }, "*");
    card.postMessage({ jsonrpc: "2.0", id: "ping", method: "ping" }, "*");
  }), message);

interface Asked { id: number; method?: string; params: Record<string, unknown> }

/** What the card asked its chat for so far. */
export const heard = (page: Page, method: string): Promise<Asked[]> =>
  page.evaluate((wanted) => (window as unknown as { heard: Asked[] }).heard.filter((one) => one.method === wanted), method);

/** One question to the server the way a chat asks it. */
export async function ask<T>(page: Page, key: string, method: string, params: object): Promise<T> {
  const answer = await page.request.post("/mcp", {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });
  const body = await answer.text();
  expect(answer.ok(), body).toBeTruthy();
  return JSON.parse(body.slice(body.indexOf("{"))).result as T;
}

/** The page of the card a tool shows its answer on. */
export async function cardOf(page: Page, key: string, tool: string): Promise<string> {
  const { tools } = await ask<{ tools: { name: string; _meta?: { ui?: { resourceUri: string } } }[] }>(page, key, "tools/list", {});
  const uri = tools.find((one) => one.name === tool)!._meta!.ui!.resourceUri;
  const { contents: [{ text }] } = await ask<{ contents: { text: string }[] }>(page, key, "resources/read", { uri });
  return text;
}

/** How far a card runs over its right edge. */
export const wide = (card: Frame) => card.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * The card at every width and text size a chat may give it, with letters as wide as an iPhone's in bold, which are
 * wider than this machine's: how high it is, and how far what's in it runs over its right edge. A slow machine takes
 * seconds for it, so both are read from the one layout.
 */
const atEverySize = (card: Frame) => card.evaluate(() => {
  const letters = document.head.appendChild(Object.assign(document.createElement("style"), { textContent: "* { letter-spacing: .06em; }" }));
  const high: Record<string, number> = {};
  const over: Record<string, number> = {};
  for (const text of [16, 17, 19, 21, 23, 26, 30]) {
    document.documentElement.style.fontSize = `${text}px`;
    for (let width = 288; width <= 640; width++) {
      document.body.style.width = `${width}px`;
      const shown = document.querySelector(".card")!;
      const at = `${width} wide, ${text}px text`;
      high[at] = shown.getBoundingClientRect().height;
      over[at] = shown.scrollWidth - shown.clientWidth;
    }
  }
  letters.remove();
  document.documentElement.style.fontSize = document.body.style.width = "";
  return { high, over };
});
export const heights = async (card: Frame) => (await atEverySize(card)).high;

/** Where a card is higher or lower than it was, and where something runs over its edge. */
export async function misfits(card: Frame, before: Record<string, number>): Promise<{ moved: string[]; spills: string[] }> {
  const { high, over } = await atEverySize(card);
  const at = Object.keys(high);
  return { moved: at.filter((one) => Math.abs(high[one] - before[one]) >= 1), spills: at.filter((one) => over[one] > 0) };
}

export const FAILED: ToolResult = { isError: true, content: [{ type: "text", text: "Something went wrong." }] };
