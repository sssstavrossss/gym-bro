import { beforeEach, describe, expect, it, vi } from "vitest";
import { MACRO_PAGES } from "../src/lib/cardPages";
import { defaultFan } from "../src/lib/fanPages";
import { PROGRESS_PAGES } from "../src/lib/progressCard";

// Settings changed offline wait on the device for the account that changed them, whoever signs in there next.
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});
// The pickers from before the keys, where a food's amount has a choice too.
vi.stubGlobal("sessionStorage", { getItem: (key: string) => (key === "gymbro-pickers" ? "before" : null) });

vi.stubGlobal("fetch", () => new Promise(() => {}));
// Nothing here comes back online by itself.
vi.stubGlobal("window", { addEventListener() {}, setTimeout, clearTimeout });
vi.stubGlobal("document", { addEventListener() {}, createElement: () => ({}) });

const server = vi.hoisted(() => ({ reachable: false, got: [] as object[] }));
vi.mock("../src/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("../src/api")>();
  return {
    ...api,
    putSettings: async (body: object) => {
      if (!server.reachable) throw new api.ServerUnreachable();
      server.got.push(body);
      return body;
    },
  };
});

/** The app opened as `account`: the modules start over, and what the device keeps stays. */
async function open(account: string) {
  vi.resetModules();
  const [{ startSync }, { noteAnswer, noteNoAnswer }, { profile }, rests, sets, foods, lists, home, cards, fan] = await Promise.all([
    import("../src/state/sync"), import("../src/state/connection"), import("../src/state/profile"), import("../src/state/exerciseRests"), import("../src/state/setPicker"), import("../src/state/foodPicker"),
    import("../src/state/accountLists"), import("../src/state/homeSections"), import("../src/state/cardPages"), import("../src/state/fanPages"),
  ]);
  startSync(account);
  profile.saved = { setPicker: "pad", foodPicker: "keypad", exerciseRests: {} } as typeof profile.saved;
  return {
    ...rests, ...sets, ...foods, ...home, ...cards, ...fan,
    goneAndBack: () => { noteNoAnswer(); noteAnswer(); },
    sendAll: () => Promise.all([rests.sendRests(), sets.sendSetPicker(), foods.sendFoodPicker(), lists.sendLists()]),
    seen: () => [rests.rememberedRest("pullups"), sets.setPicker.value, foods.foodPicker.value],
    layout: () => ({ off: home.homeSections.hidden, pagesOff: cards.cardPages.progress, order: cards.pageOrder.macros, fan: fan.fanLayout.value }),
  };
}

describe("settings changed offline", () => {
  beforeEach(async () => {
    kept.clear();
    server.reachable = false;
    server.got = [];
    const ann = await open("ann");
    ann.rememberRest("pullups", 90);
    await ann.chooseSetPicker("strips");
    await ann.chooseFoodPicker("tape");
    ann.setSectionShown("foods", false);
    ann.setPageShown("progress", PROGRESS_PAGES, "sodium", false);
    ann.setPagePlace("macros", MACRO_PAGES, "vitamins", 0);
    ann.saveFanLayout([["scan"]]);
    await ann.sendAll();
  });

  it("aren't shown to or sent by the next person on the device", async () => {
    server.reachable = true;
    const ben = await open("ben");
    expect(ben.seen()).toEqual([null, "pad", "keypad"]);
    expect(ben.layout()).toEqual({ off: [], pagesOff: [], order: [], fan: defaultFan() });
    await ben.sendAll();
    expect(server.got).toEqual([]);
  });

  it("go once the one who changed them is back, and only once", async () => {
    await open("ben");
    server.reachable = true;
    const ann = await open("ann");
    expect(ann.seen()).toEqual([90, "strips", "tape"]);
    const order = ["vitamins", ...MACRO_PAGES.filter((page) => page !== "vitamins")];
    expect(ann.layout()).toEqual({ off: ["foods"], pagesOff: ["sodium"], order, fan: [["scan"]] });
    await ann.sendAll();
    expect(server.got).toHaveLength(7);
    expect(Object.assign({}, ...server.got)).toEqual({
      exerciseRests: { pullups: 90 }, setPicker: "strips", foodPicker: "tape",
      homeHidden: ["foods"], progressHidden: ["sodium"], macrosOrder: order, fanPages: ["scan"],
    });

    await (await open("ann")).sendAll();
    expect(server.got).toHaveLength(7);
  });

  it("go when the server answers again", async () => {
    const ann = await open("ann");
    server.reachable = true;
    ann.goneAndBack();
    await vi.waitFor(() => expect(Object.assign({}, ...server.got)).toMatchObject({ homeHidden: ["foods"], fanPages: ["scan"] }));
  });
});
