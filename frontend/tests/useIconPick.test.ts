import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";

const getNameIcons = vi.fn<(name: string) => Promise<{ food: string; recipe: string }>>();
vi.mock("../src/api", () => ({ getNameIcons: (name: string) => getNameIcons(name) }));
const { ICON_LOOKUP_MS, useIconPick } = await import("../src/lib/useIconPick");

const answer = (food: string) => Promise.resolve({ food, recipe: "dish" });

function setup(kind: "food" | "recipe" = "food", typed = "") {
  const name = ref(typed);
  const scope = effectScope();
  const icon = scope.run(() => useIconPick(kind, () => name.value))!;
  const type = async (text: string, wait = ICON_LOOKUP_MS) => {
    name.value = text;
    await nextTick();
    await vi.advanceTimersByTimeAsync(wait);
  };
  return { icon, type, scope };
}

beforeEach(() => {
  vi.useFakeTimers();
  getNameIcons.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("the editor's icon", () => {
  it("asks once typing pauses and takes the answer", async () => {
    getNameIcons.mockReturnValue(answer("fish"));
    const { icon, type } = setup();
    expect(icon.auto.value).toBe("other");
    await type("Lak", 100);
    await type("Laks");
    expect(getNameIcons.mock.calls).toEqual([["Laks"]]);
    expect(icon.auto.value).toBe("fish");
  });

  it("keeps the answer for the last name when an earlier one arrives late", async () => {
    let late!: (value: { food: string; recipe: string }) => void;
    getNameIcons.mockReturnValueOnce(new Promise((done) => { late = done; })).mockReturnValueOnce(answer("bread"));
    const { icon, type } = setup();
    await type("Laks");
    await type("Laks på brød");
    late({ food: "fish", recipe: "dish" });
    await vi.advanceTimersByTimeAsync(0);
    expect(icon.auto.value).toBe("bread");
  });

  it("keeps what it had when the server can't be reached", async () => {
    getNameIcons.mockReturnValueOnce(answer("fish")).mockImplementationOnce(() => Promise.reject(new Error("offline")));
    const { icon, type } = setup();
    await type("Laks");
    await type("Laks og ris");
    expect(icon.auto.value).toBe("fish");
  });

  it("gives a blank recipe name the dish without asking", () => {
    const { icon } = setup("recipe");
    expect(icon.auto.value).toBe("dish");
    expect(getNameIcons).not.toHaveBeenCalled();
  });

  it("writes nothing untouched, the key when picked, and auto when the pick is dropped", async () => {
    const { icon } = setup();
    icon.reset({ icon: "dish", iconPick: "dish" });
    expect(icon.auto.value).toBeNull();
    expect(icon.write()).toEqual({});
    icon.pick.value = "meat";
    expect(icon.write()).toEqual({ icon: "meat" });
    icon.pick.value = null;
    expect(icon.write()).toEqual({ icon: "auto" });
  });

  it("starts an unpicked food on its own icon", () => {
    const { icon } = setup();
    icon.reset({ icon: "fish", iconPick: null });
    expect(icon.auto.value).toBe("fish");
    expect(icon.write()).toEqual({});
  });

  it("writes From the name when it is chosen, though the food opened from an old copy with no pick", () => {
    const { icon } = setup();
    icon.reset({ icon: "fish", iconPick: null });
    icon.pick.value = null;
    expect(icon.write()).toEqual({ icon: "auto" });
  });

  it("forgets what was chosen when the next recipe opens", () => {
    const { icon } = setup("recipe");
    icon.reset({ icon: "dish", iconPick: null });
    icon.pick.value = "egg";
    icon.reset({ icon: "bread", iconPick: "bread" });
    expect(icon.pick.value).toBe("bread");
    expect(icon.write()).toEqual({});
  });
});
