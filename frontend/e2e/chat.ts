import type { Frame, Page } from "@playwright/test";

/** What a chat allows a card that asks for nothing (MCP Apps, "Content Security Policy"). */
const ALLOWED = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

export interface ToolResult { structuredContent?: unknown; content: { type: "text"; text: string }[]; isError?: boolean }

interface Chat {
  /** The card's page, as the server hands it out. */
  card: string;
  /** What the tool answers, first and on each later try. None, or null for a try, keeps the card waiting. */
  results: (ToolResult | null)[];
  theme?: "light" | "dark";
  /** What this chat can do for a card. */
  can?: { openLinks?: object; serverTools?: object };
}

/** A chat with one card in it: the page shut in as chats do it, met over postMessage, and as high as it asks to be. */
export async function chat(page: Page, { card, results, theme = "dark", can = { openLinks: {}, serverTools: {} } }: Chat): Promise<Frame> {
  await page.setContent(`<html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>A chat</title><body style="margin: 16px; background: ${theme === "dark" ? "#262624" : "#faf9f5"}; color-scheme: ${theme}"><main></main></body></html>`);
  await page.evaluate(({ html, results, theme, can }) => {
    const frame = document.createElement("iframe");
    const heard: unknown[] = [];
    Object.assign(window, { heard });
    addEventListener("message", ({ source, data }) => {
      if (source !== frame.contentWindow) return;
      heard.push(data);
      const say = (message: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...message }, "*");
      if (data.method === "ui/initialize") {
        say({ id: data.id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "A chat", version: "1" }, hostCapabilities: can, hostContext: { theme } } });
      } else if (data.method === "ui/notifications/initialized") {
        say({ method: "ui/notifications/tool-input", params: { arguments: { weekOf: "2026-01-01" } } });
        if (results.length) say({ method: "ui/notifications/tool-result", params: results.shift() });
      } else if (data.method === "tools/call") {
        const result = results.shift();
        if (result) say({ id: data.id, result });
      } else if (data.method === "ui/open-link") {
        say({ id: data.id, result: {} });
      } else if (data.method === "ui/notifications/size-changed") {
        frame.style.height = `${data.params.height}px`;
      }
    });
    frame.setAttribute("sandbox", "allow-scripts");
    frame.title = "Gym Bro";
    frame.style.cssText = "display: block; width: 100%; height: 0; border: 0";
    frame.srcdoc = html;
    document.querySelector("main")!.append(frame);
  }, { html: card.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${ALLOWED}">`), results, theme, can });
  return (await (await page.waitForSelector("iframe")).contentFrame())!;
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
