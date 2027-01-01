import { describe, expect, it } from "vitest";
import { callLine, connectCommand, connectionLine, disconnectWords, endsLine, freshRows, rightCaption, rightsSaver, seesSomething, toggleRight, whenLabel, type AiRight } from "../src/lib/connectedAis";

const zone = "Europe/Oslo";
const now = new Date("2026-12-29T11:30:00Z");
const later = "2027-03-29T10:00:00Z";

describe("connected AIs", () => {
  it("says what a connection sees", () => {
    const key = { signedIn: false, expiresAt: later };
    expect(connectionLine({ ...key, rights: ["food", "training"] }, now)).toBe("Sees food, weight, training · changes nothing");
    expect(connectionLine({ ...key, rights: [] }, now)).toBe("Sees nothing · changes nothing");
    expect(connectionLine({ signedIn: true, expiresAt: later, rights: ["food"] }, now)).toBe("Sees food, weight · changes nothing");
    expect(connectionLine({ ...key, rights: ["training", "plans"] }, now)).toBe("Sees training · prepares plans");
    // It can't draft one without your training.
    expect(connectionLine({ ...key, rights: ["food", "plans"] }, now)).toBe("Sees food, weight · changes nothing");
    expect(connectionLine({ ...key, rights: ["food", "meals"] }, now)).toBe("Sees food, weight · prepares meals and weigh-ins");
    expect(connectionLine({ ...key, rights: ["food", "training", "plans", "meals"] }, now)).toBe("Sees food, weight, training · prepares plans, meals and weigh-ins");
    // A meal is shown with its day, so that needs your food. A weigh-in doesn't.
    expect(connectionLine({ ...key, rights: ["training", "meals"] }, now)).toBe("Sees training · prepares weigh-ins");
    expect(connectionLine({ ...key, rights: ["meals"] }, now)).toBe("Sees nothing · changes nothing");
  });

  it("says that a connection has ended, and why", () => {
    const ended = { rights: ["food"] as AiRight[], expiresAt: "2026-12-29T11:30:00Z" };
    expect(connectionLine({ ...ended, signedIn: false }, now)).toBe("Its key has ended");
    expect(connectionLine({ ...ended, signedIn: true }, now)).toBe("Ended after 90 days without use");
  });

  it("switches one right and keeps their order", () => {
    expect(toggleRight(["training"], "food")).toEqual(["food", "training"]);
    expect(toggleRight(["food", "training"], "food")).toEqual(["training"]);
    expect(toggleRight(["food", "training"], "notes")).toEqual(["food", "training", "notes"]);
    expect(toggleRight(["training", "plans"], "notes")).toEqual(["training", "notes", "plans"]);
  });

  it("says what preparing plans and meals needs, and that they see nothing by themselves", () => {
    expect(rightCaption("plans", ["training"])).toBe("And swaps. You save each one yourself");
    expect(rightCaption("plans", ["plans"])).toBe("Needs training on too");
    expect(rightCaption("meals", ["food"])).toBe("You log each one yourself");
    expect(rightCaption("meals", ["training", "meals"])).toBe("Meals need food on too");
    expect(rightCaption("food", [])).toBe("What you logged, your targets, your trend");
    expect(seesSomething(["plans", "meals"])).toBe(false);
    expect(seesSomething(["notes", "plans"])).toBe(true);
  });

  it("says when a connection ends, by the person's own day", () => {
    const key = { signedIn: false, createdAt: "2026-12-28T23:30:00Z" };
    const signedIn = { ...key, signedIn: true };
    expect(endsLine({ ...key, expiresAt: "2027-03-28T22:30:00Z" }, now, zone)).toBe("This key ends on 29 Mar.");
    expect(endsLine({ ...key, expiresAt: "2026-12-01T10:00:00Z" }, now, zone)).toBe("This key ended on 1 Dec. Make a new one.");
    expect(endsLine({ ...signedIn, expiresAt: later }, now, zone)).toBe("Connected 29 Dec. Ends after 90 days without use.");
    expect(endsLine({ ...signedIn, createdAt: "2026-08-01T10:00:00Z", expiresAt: "2026-12-01T10:00:00Z" }, now, zone)).toBe("Connected 1 Aug. Ended on 1 Dec. Connect it again.");
  });

  it("says what connecting it again takes, before disconnecting", () => {
    expect(disconnectWords({ signedIn: false })).toContain("you make a new key.");
    expect(disconnectWords({ signedIn: true })).toContain("you allow it again.");
  });

  it("takes the server's list and keeps the rows it was already showing", () => {
    const [claude, code, chat] = ["claude", "code", "chat"].map((id) => ({ id }));
    const rows = freshRows([claude, code], [{ id: "code" }, chat]);
    expect(rows).toEqual([{ id: "code" }, { id: "chat" }]);
    expect(rows[0]).toBe(code);
  });

  it("gives the command to run once", () => {
    expect(connectCommand("https://gym.example", "gb_abc")).toBe(
      'claude mcp remove --scope user gym-bro; claude mcp add --scope user --transport http gym-bro https://gym.example/mcp --header "Authorization: Bearer gb_abc"',
    );
  });

  it("says what it looked at", () => {
    expect(callLine({ tool: "get_week", from: "2026-12-21", to: "2026-12-27" }).text).toBe("Looked at the week of 21 Dec");
    expect(callLine({ tool: "show_week", from: "2026-12-14", to: "2026-12-27" }).text).toBe("Showed the week of 21 Dec and the one before");
    expect(callLine({ tool: "get_food", from: "2026-12-22", to: "2026-12-28" })).toEqual({ icon: "food", text: "Looked at food, 22 – 28 Dec" });
    expect(callLine({ tool: "get_weight", from: "2026-11-30", to: "2026-12-28" }).text).toBe("Looked at weight, 30 Nov – 28 Dec");
    expect(callLine({ tool: "get_workouts", from: "2026-12-28", to: "2026-12-28" }).text).toBe("Looked at workouts, 28 Dec");
    expect(callLine({ tool: "get_plan", from: null, to: null }).text).toBe("Looked at your plans");
    expect(callLine({ tool: "draft_plan", from: null, to: null }).text).toBe("Drafted a plan");
    expect(callLine({ tool: "save_plan", from: null, to: null }).text).toBe("Saved a plan");
    expect(callLine({ tool: "get_swaps", from: null, to: null }).text).toBe("Looked at what fits instead of an exercise");
    expect(callLine({ tool: "undo_plan", from: null, to: null }).text).toBe("Took a saved plan back");
    expect(callLine({ tool: "prepare_swap", from: null, to: null }).text).toBe("Prepared a swap in your plan");
    expect(callLine({ tool: "save_swap", from: null, to: null }).text).toBe("Swapped an exercise in your plan");
    expect(callLine({ tool: "undo_swap", from: null, to: null }).text).toBe("Took a saved swap back");
    expect(callLine({ tool: "get_next_workout", from: null, to: null }).text).toBe("Looked at your next workout");
    expect(callLine({ tool: "get_strength", from: null, to: null }).text).toBe("Looked at your strength");
    expect(callLine({ tool: "get_log_overview", from: null, to: null }).text).toBe("Looked at what's in your log");
    expect(callLine({ tool: "how_it_works", from: null, to: null }).text).toBe("Looked up how Gym Bro works");
    expect(callLine({ tool: "find_foods", from: null, to: null })).toEqual({ icon: "food", text: "Looked for foods to log" });
    expect(callLine({ tool: "prepare_meal", from: "2026-12-29", to: "2026-12-29" })).toEqual({ icon: "food", text: "Prepared a meal, 29 Dec" });
    expect(callLine({ tool: "log_meal", from: "2026-12-29", to: "2026-12-29" }).text).toBe("Logged a meal, 29 Dec");
    expect(callLine({ tool: "undo_meal", from: null, to: null }).text).toBe("Took a logged meal back");
    expect(callLine({ tool: "prepare_weigh_in", from: "2026-12-29", to: "2026-12-29" })).toEqual({ icon: "scale", text: "Prepared a weigh-in, 29 Dec" });
    expect(callLine({ tool: "log_weigh_in", from: "2026-12-29", to: "2026-12-29" }).text).toBe("Logged a weigh-in, 29 Dec");
    expect(callLine({ tool: "undo_weigh_in", from: null, to: null }).text).toBe("Took a logged weigh-in back");
    expect(callLine({ tool: "get_sleep", from: null, to: null })).toEqual({ icon: "list", text: "Looked at your data" });
  });

  it("says when, by the person's own day", () => {
    expect(whenLabel("2026-12-29T11:04:00Z", now, zone)).toBe("12:04");
    expect(whenLabel("2026-12-28T23:30:00Z", now, zone)).toBe("00:30");
    expect(whenLabel("2026-12-28T11:04:00Z", now, zone)).toBe("Yesterday");
    expect(whenLabel("2026-12-23T11:04:00Z", now, zone)).toBe("Wed");
    expect(whenLabel("2026-12-22T11:04:00Z", now, zone)).toBe("22 Dec");
  });
});

describe("saving what an AI sees", () => {
  /** A server where each save waits its turn, then does what `answers` says. "lost" keeps the change but fails. */
  function setUp(answers: ("ok" | "refused" | "lost")[], canRead = true) {
    const server = { rights: ["food"] as AiRight[], failures: 0, canRead };
    const saver = rightsSaver({
      put: async (_id, rights) => {
        const answer = answers.shift();
        await Promise.resolve();
        if (answer !== "refused") server.rights = [...rights];
        if (answer !== "ok") throw new Error(answer);
      },
      read: async () => {
        if (!server.canRead) throw new Error("offline");
        return server.rights;
      },
      failed: () => { server.failures += 1; },
    });
    return { server, saver, row: { id: "a", rights: ["food"] as AiRight[] } };
  }

  it("keeps a right off when switching it on failed but off again didn't", async () => {
    const { server, saver, row } = setUp(["refused", "ok"]);
    saver.tap(row, "notes");
    saver.tap(row, "notes");
    await saver.settled();
    expect(row.rights).toEqual(["food"]);
    expect(server.rights).toEqual(["food"]);
    expect(server.failures).toBe(0);
  });

  it("goes back to what the server has when the last save fails", async () => {
    const { server, saver, row } = setUp(["ok", "refused"]);
    saver.tap(row, "training");
    saver.tap(row, "notes");
    await saver.settled();
    expect(row.rights).toEqual(["food", "training"]);
    expect(server.rights).toEqual(["food", "training"]);
    expect(server.failures).toBe(1);
  });

  it("shows a change whose answer was lost", async () => {
    const { server, saver, row } = setUp(["lost"]);
    saver.tap(row, "notes");
    await saver.settled();
    expect(row.rights).toEqual(["food", "notes"]);
    expect(server.failures).toBe(1);
  });

  it("goes back to the last saved rights when the server can't be reached", async () => {
    const { saver, row } = setUp(["ok", "refused"], false);
    saver.tap(row, "training");
    saver.tap(row, "food");
    await saver.settled();
    expect(row.rights).toEqual(["food", "training"]);
  });

  it("never says a right is off when the server may have it on, and looks again once it can", async () => {
    const { server, saver, row } = setUp(["lost", "refused"], false);
    saver.tap(row, "notes");
    saver.tap(row, "notes");
    await saver.settled();
    expect(server.rights).toEqual(["food", "notes"]);
    expect(row.rights).toEqual(["food", "notes"]);
    expect(server.failures).toBe(1);

    server.rights = ["food"];
    server.canRead = true;
    saver.recheck(row);
    await saver.settled();
    expect(row.rights).toEqual(["food"]);
  });

  it("doesn't look again over a tap that's still being saved", async () => {
    const { server, saver, row } = setUp(["refused", "ok"], false);
    saver.tap(row, "notes");
    await saver.settled();
    expect(row.rights).toEqual(["food", "notes"]);
    server.canRead = true;
    saver.tap(row, "training");
    saver.recheck(row);
    await saver.settled();
    expect(row.rights).toEqual(["food", "training", "notes"]);
    expect(server.rights).toEqual(["food", "training", "notes"]);
  });

  it("doesn't let a look asked for before a tap undo the tap", async () => {
    const { server, saver, row } = setUp(["lost", "ok"]);
    server.rights = ["food", "notes"];
    row.rights = ["food", "notes"];
    saver.tap(row, "notes");
    saver.recheck(row);
    saver.tap(row, "notes");
    await saver.settled();
    expect(server.rights).toEqual(["food", "notes"]);
    expect(row.rights).toEqual(["food", "notes"]);
  });

  /** One order of events from a right that's on or off. The answers go to the request that's waiting, if there is one. */
  async function play(events: readonly string[], start: AiRight[]) {
    let rights = start;
    const waiting: { answer?: (how: string) => void } = {};
    const asked = <T>(done: (how: string) => T) =>
      new Promise<T>((resolve, reject) => {
        waiting.answer = (how) => {
          waiting.answer = undefined;
          const value = done(how);
          if (how === "answered") resolve(value);
          else reject(new Error(how));
        };
      });
    const saver = rightsSaver({
      put: (_id, wanted) => asked((how) => { if (how !== "refused") rights = [...wanted]; }),
      read: () => asked(() => rights),
      failed: () => {},
    });
    const row = { id: "a", rights: start };
    const pause = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
    const rest = async () => { for (await pause(); waiting.answer; await pause()) waiting.answer("answered"); };
    for (const event of events) {
      if (event === "tap") saver.tap(row, "notes");
      else if (event === "recheck") saver.recheck(row);
      else waiting.answer?.(event);
      await pause();
    }
    await rest();
    const shownOff = rights.filter((right) => !row.rights.includes(right));
    saver.recheck(row);
    await rest();
    return { shownOff, shown: row.rights, rights };
  }

  it("never leaves a right off that the server has on, whatever the order", async () => {
    const wrong: string[] = [];
    let orders: string[][] = [[]];
    for (let length = 1; length <= 6; length += 1) {
      orders = orders.flatMap((order) => ["tap", "recheck", "answered", "lost", "refused"].map((event) => [...order, event]));
    }
    for (const order of orders) {
      for (const start of [[], ["notes"]] as AiRight[][]) {
        const { shownOff, shown, rights } = await play(order, start);
        if (shownOff.length || shown.join() !== rights.join()) wrong.push(`${start.join() || "off"}: ${order.join(" ")}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
