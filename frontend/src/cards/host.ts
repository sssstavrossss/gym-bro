// The chat around a card: MCP Apps (2026-01-26), which is JSON-RPC over postMessage, and only what a card needs of it.
import { shallowReactive } from "vue";

type Id = number | string;
interface Message { jsonrpc?: string; id?: Id; method?: string; params?: unknown; result?: unknown; error?: unknown }
interface HostContext { theme?: "light" | "dark" }
interface Hello { hostCapabilities?: { openLinks?: object; serverTools?: object }; hostContext?: HostContext }
interface ToolResult { structuredContent?: unknown; isError?: boolean }

export type CardState<T> = { is: "loading" } | { is: "ready"; answer: T } | { is: "failed" };

interface State<T> { now: CardState<T>; canOpen: boolean; canCall: boolean }

/** What a tool said to a card that called it: its answer, that it wouldn't, or nothing in time, and then nobody knows what it did. */
export type Reply = { is: "answer"; answer: unknown } | { is: "refused" } | { is: "silent" };

export interface Card<T> {
  state: Readonly<State<T>>;
  open(url: string): void;
  /** Asks again for the answer this card was made for. */
  retry(): void;
  call(tool: string, args: object): Promise<Reply>;
  /** Says something in the chat for the person. False when the chat, or the person, won't have it. */
  say(text: string): Promise<boolean>;
  /** Leaves the AI a note for its next turn, in place of the last one. */
  note(text: string): void;
}

/** How long a tool may take. A chat may ask its person first, and an answer to a retry that comes later still counts. */
const TRY_MS = 30_000;

/**
 * Meets the chat, and shows the answer of the `tool` this card was made for once the chat hands it over. `read` turns
 * that answer into what the card draws, and throws or gives null when it can't.
 */
export function useCard<T>(tool: string, read: (answer: unknown) => T | null): Card<T> {
  const state = shallowReactive<State<T>>({ now: { is: "loading" }, canOpen: false, canCall: false });
  const waiting = new Map<Id, { done: (result: unknown) => void; failed: () => void }>();
  let asked: unknown = {};
  let last = 0;
  /** The chat's own answer is the first try, 0. */
  let newest = 0;
  let patience = 0;

  const send = (message: Message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const request = (method: string, params: unknown) => new Promise<unknown>((done, failed) => {
    const id = ++last;
    waiting.set(id, { done, failed: () => failed(new Error(method)) });
    send({ id, method, params });
  });

  /** What an older try says too late is still good when it's an answer, and nothing when it's a failure. */
  const show = (result: ToolResult | undefined, of: number) => {
    let answer: T | null = null;
    try {
      if (result && !result.isError) answer = read(result.structuredContent);
    } catch {
      // Unreadable is as good as none.
    }
    if (answer === null) return failed(of);
    clearTimeout(patience);
    state.now = { is: "ready", answer };
  };
  const failed = (of: number) => {
    if (of !== newest || state.now.is === "ready") return;
    clearTimeout(patience);
    state.now = { is: "failed" };
  };

  // The page is clear around the card's corners only while its colour scheme is the chat's.
  const dress = (context: HostContext | undefined) => {
    if (context?.theme) document.documentElement.style.colorScheme = context.theme;
  };

  const hear: Record<string, (params: never) => void> = {
    "ui/notifications/tool-input": (params: { arguments?: unknown }) => { asked = params.arguments ?? {}; },
    "ui/notifications/tool-result": (params: ToolResult) => show(params, 0),
    "ui/notifications/tool-cancelled": () => failed(0),
    "ui/notifications/host-context-changed": (params: HostContext) => dress(params),
  };

  window.addEventListener("message", (event: MessageEvent<Message>) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== "2.0") return;
    const { id, method, params, result, error } = event.data;
    if (method === undefined) {
      const call = waiting.get(id!);
      waiting.delete(id!);
      if (error === undefined) call?.done(result);
      else call?.failed();
    } else if (id === undefined) {
      hear[method]?.((params ?? {}) as never);
    } else {
      send(method === "ping" || method === "ui/resource-teardown" ? { id, result: {} } : { id, error: { code: -32601, message: `No ${method} here` } });
    }
  });

  void request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "Gym Bro", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] },
  }).then((result) => {
    const { hostCapabilities, hostContext } = result as Hello;
    state.canOpen = !!hostCapabilities?.openLinks;
    state.canCall = !!hostCapabilities?.serverTools;
    dress(hostContext);
    send({ method: "ui/notifications/initialized" });
    keepTold(({ width, height }) => send({ method: "ui/notifications/size-changed", params: { width, height } }));
  }, () => failed(0));

  return {
    state,
    // The chat asks before it leaves for a link, and says no by itself.
    open: (url) => void request("ui/open-link", { url }).catch(() => undefined),
    retry() {
      const mine = ++newest;
      state.now = { is: "loading" };
      patience = window.setTimeout(() => failed(mine), TRY_MS);
      void request("tools/call", { name: tool, arguments: asked }).then((result) => show(result as ToolResult, mine), () => failed(mine));
    },
    call: (name, args) => new Promise((done) => {
      window.setTimeout(() => done({ is: "silent" }), TRY_MS);
      request("tools/call", { name, arguments: args }).then((result) => {
        const { isError, structuredContent } = result as ToolResult;
        done(isError || !structuredContent ? { is: "refused" } : { is: "answer", answer: structuredContent });
      }, () => done({ is: "silent" }));
    }),
    say: (text) => request("ui/message", { role: "user", content: [{ type: "text", text }] }).then((result) => !(result as { isError?: boolean }).isError, () => false),
    note: (text) => void request("ui/update-model-context", { content: [{ type: "text", text }] }).catch(() => undefined),
  };
}

/** Tells the size the card needs, now and whenever it changes. */
function keepTold(tell: (size: { width: number; height: number }) => void) {
  const page = document.documentElement;
  let told = 0;
  new ResizeObserver(() => {
    const height = Math.ceil(page.getBoundingClientRect().height);
    if (height === told) return;
    told = height;
    tell({ width: window.innerWidth, height });
  }).observe(page);
}
