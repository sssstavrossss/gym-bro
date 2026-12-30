import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A switch of the set dock's picker that hasn't reached the server (state/setPicker.ts).
const store = (items: Record<string, string>) => ({
  getItem: (key: string) => items[key] ?? null,
  setItem: (key: string, value: string) => { items[key] = value; },
  removeItem: (key: string) => { delete items[key]; },
});
const session: Record<string, string> = {};

describe("a switch to the keys still waiting on this device", () => {
  beforeAll(() => {
    vi.stubGlobal("localStorage", store({ "gymbro-set-picker-pending:ann": "keys" }));
    vi.stubGlobal("sessionStorage", store(session));
  });
  beforeEach(() => {
    vi.resetModules();
    delete session["gymbro-pickers"];
  });

  async function picked(account = "ann"): Promise<string> {
    const { profile } = await import("../src/state/profile");
    profile.saved = { setPicker: "strips" } as typeof profile.saved;
    const { setPicker, useSetPickerAccount } = await import("../src/state/setPicker");
    useSetPickerAccount(account);
    return setPicker.value;
  }

  it("is the picker in use before the account's", async () => {
    expect(await picked()).toBe("keys");
  });

  it("gives way to the account's where the keys aren't offered", async () => {
    session["gymbro-pickers"] = "before";
    expect(await picked()).toBe("strips");
  });

  it("isn't another account's", async () => {
    expect(await picked("ben")).toBe("strips");
  });
});
