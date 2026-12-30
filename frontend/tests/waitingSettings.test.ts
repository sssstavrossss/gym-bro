import { beforeEach, describe, expect, it, vi } from "vitest";

// Settings changed offline wait on the device for the account that changed them, whoever signs in there next.
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});
// The pickers from before the keys, where a food's amount has a choice too.
vi.stubGlobal("sessionStorage", { getItem: (key: string) => (key === "gymbro-pickers" ? "before" : null) });

// Nothing here comes back online by itself.
vi.stubGlobal("window", { addEventListener() {} });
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
  const [{ startSync }, { profile }, rests, sets, foods] = await Promise.all([
    import("../src/state/sync"), import("../src/state/profile"), import("../src/state/exerciseRests"), import("../src/state/setPicker"), import("../src/state/foodPicker"),
  ]);
  startSync(account);
  profile.saved = { setPicker: "pad", foodPicker: "keypad", exerciseRests: {} } as typeof profile.saved;
  return {
    ...rests, ...sets, ...foods,
    sendAll: () => Promise.all([rests.sendRests(), sets.sendSetPicker(), foods.sendFoodPicker()]),
    seen: () => [rests.rememberedRest("pullups"), sets.setPicker.value, foods.foodPicker.value],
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
    await ann.sendAll();
  });

  it("aren't shown to or sent by the next person on the device", async () => {
    server.reachable = true;
    const ben = await open("ben");
    expect(ben.seen()).toEqual([null, "pad", "keypad"]);
    await ben.sendAll();
    expect(server.got).toEqual([]);
  });

  it("go once the one who changed them is back, and only once", async () => {
    await open("ben");
    server.reachable = true;
    const ann = await open("ann");
    expect(ann.seen()).toEqual([90, "strips", "tape"]);
    await ann.sendAll();
    expect(server.got).toEqual([{ exerciseRests: { pullups: 90 } }, { setPicker: "strips" }, { foodPicker: "tape" }]);

    await (await open("ann")).sendAll();
    expect(server.got).toHaveLength(3);
  });
});
