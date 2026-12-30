import { beforeEach, expect, it, vi } from "vitest";
import type { AccountList } from "../src/state/accountLists";

const api = vi.hoisted(() => ({ putSettings: vi.fn() }));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  putSettings: api.putSettings,
}));

const { ApiError, ServerUnreachable } = await import("../src/api");
const { profile } = await import("../src/state/profile");
const { accountList, saveList, sendLists, useListsAccount } = await import("../src/state/accountLists");

function account(lists: Partial<Record<AccountList, string[] | null>>): void {
  profile.saved = lists as typeof profile.saved;
}

beforeEach(() => {
  useListsAccount("ann");
  api.putSettings.mockReset().mockImplementation(async (body: object) => body);
  account({ homeHidden: ["foods"], macrosHidden: null });
});

it("reads the account's lists, and a change shows at once and is saved", async () => {
  expect(accountList("homeHidden")).toEqual(["foods"]);
  expect(accountList("macrosHidden")).toBeNull();
  saveList("homeHidden", []);
  expect(accountList("homeHidden")).toEqual([]);
  await sendLists();
  expect(api.putSettings.mock.calls).toEqual([[{ homeHidden: [] }]]);
  expect(profile.saved?.homeHidden).toEqual([]);
  expect(accountList("homeHidden")).toEqual([]);
});

it("sends nothing for an account that never chose", async () => {
  account({});
  await sendLists();
  expect(api.putSettings).not.toHaveBeenCalled();
});

it.each([
  ["made offline", new ServerUnreachable()],
  ["the server failed on", new ApiError("Something went wrong.", 500)],
])("keeps a change %s over the account's, and sends it next time", async (_, failure) => {
  api.putSettings.mockRejectedValueOnce(failure);
  saveList("homeHidden", ["progress"]);
  await sendLists();
  account({ homeHidden: ["foods"] });
  expect(accountList("homeHidden")).toEqual(["progress"]);
  await sendLists();
  expect(api.putSettings).toHaveBeenLastCalledWith({ homeHidden: ["progress"] });
  expect(profile.saved?.homeHidden).toEqual(["progress"]);
});

it("drops a list the server turns away and still sends the others", async () => {
  api.putSettings.mockRejectedValueOnce(new ApiError("Choose other pages.", 400));
  saveList("homeHidden", ["progress"]);
  saveList("fanPages", ["scan"]);
  await sendLists();
  expect(accountList("homeHidden")).toEqual(["foods"]);
  expect(accountList("fanPages")).toEqual(["scan"]);
  expect(api.putSettings).toHaveBeenCalledTimes(2);
});

it("sends a change made while the last one was on its way, and keeps the newest on screen", async () => {
  saveList("homeHidden", ["progress"]);
  saveList("homeHidden", ["macros"]);
  await sendLists();
  expect(api.putSettings.mock.calls).toEqual([[{ homeHidden: ["progress"] }], [{ homeHidden: ["macros"] }]]);
  expect(accountList("homeHidden")).toEqual(["macros"]);
});

it("keeps a change waiting that another tab made to another list", async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  try {
    api.putSettings.mockRejectedValue(new ServerUnreachable());
    useListsAccount("ann");
    vi.resetModules();
    const otherTab = await import("../src/state/accountLists");
    otherTab.useListsAccount("ann");
    otherTab.saveList("homeHidden", ["progress"]);
    saveList("macrosHidden", ["vitamins"]);
    await Promise.all([otherTab.sendLists(), sendLists()]);

    useListsAccount("ann");
    expect(accountList("homeHidden")).toEqual(["progress"]);
    expect(accountList("macrosHidden")).toEqual(["vitamins"]);
  } finally {
    vi.unstubAllGlobals();
  }
});
