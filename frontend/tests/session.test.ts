import { beforeEach, describe, expect, it, vi } from "vitest";

type Account = { homeAccountId: string; localAccountId: string; username: string };

/** What the browser keeps for every tab, as MSAL shares it through localStorage. */
const device = vi.hoisted(() => ({
  accounts: [] as Account[],
  active: null as string | null,
  /** What coming back from Entra gives this page load. */
  back: null as Account | Error | null,
  login: [] as (string | undefined)[],
  loggedOut: [] as (string | undefined)[],
}));

vi.mock("@azure/msal-browser", () => {
  class AuthError extends Error {
    constructor(public errorCode: string, public errorMessage = "") {
      super(errorCode);
    }
  }
  class InteractionRequiredAuthError extends AuthError {}
  class PublicClientApplication {
    async initialize() {}
    async handleRedirectPromise() {
      const back = device.back;
      device.back = null;
      if (back instanceof Error) throw back;
      if (back && !device.accounts.some((each) => each.homeAccountId === back.homeAccountId)) device.accounts.push(back);
      return back && { account: back };
    }
    getAllAccounts() {
      return [...device.accounts];
    }
    getActiveAccount() {
      return this.getAccount({ homeAccountId: device.active ?? "" });
    }
    setActiveAccount(account: Account) {
      device.active = account.homeAccountId;
    }
    getAccount({ homeAccountId }: { homeAccountId: string }) {
      return device.accounts.find((each) => each.homeAccountId === homeAccountId) ?? null;
    }
    async clearCache({ account }: { account: Account }) {
      device.accounts = device.accounts.filter((each) => each.homeAccountId !== account.homeAccountId);
      if (device.active === account.homeAccountId) device.active = null;
    }
    async acquireTokenSilent({ account }: { account: Account }) {
      return { accessToken: `token of ${account.username}` };
    }
    async loginRedirect({ prompt }: { prompt?: string }) {
      device.login.push(prompt);
    }
    async logoutRedirect({ account }: { account?: Account }) {
      device.loggedOut.push(account?.username);
      if (account) await this.clearCache({ account });
    }
  }
  return { AuthError, InteractionRequiredAuthError, PublicClientApplication };
});

const forgetAnswers = vi.hoisted(() => vi.fn(async (_account: string) => {}));
vi.mock("../src/offline/cache", () => ({ forgetAnswers }));

const config = { tenantSubdomain: "gym", tenantId: "t", spaClientId: "spa", apiClientId: "api", apiScope: "api://api/access" };
const ann: Account = { homeAccountId: "ann.home", localAccountId: "ann", username: "ann@example.com" };
const ben: Account = { homeAccountId: "ben.home", localAccountId: "ben", username: "ben@example.com" };
const reload = vi.fn();

function memory(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

/** A page load: the module starts over, and what the device keeps stays. */
async function openTab() {
  vi.resetModules();
  return import("../src/auth/session");
}

async function entraSays(code: string) {
  const { AuthError } = await import("@azure/msal-browser");
  device.back = new AuthError(code);
}

beforeEach(() => {
  Object.assign(device, { accounts: [], active: null, back: null, login: [], loggedOut: [] });
  forgetAnswers.mockClear();
  reload.mockClear();
  vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal("window", { location: { origin: "https://gym.example", reload } });
});

describe("one account on a device at a time", () => {
  it("signs the first account out on this device once another one is picked", async () => {
    device.accounts = [ann];
    device.back = ben;
    const tab = await openTab();
    expect(await tab.currentAccount(config)).toEqual(ben);
    expect(await tab.accessToken(config)).toBe("token of ben@example.com");
    expect(device.accounts).toEqual([ben]);
    expect(forgetAnswers.mock.calls).toEqual([["ann"]]);
  });

  it("opens again in a tab that still shows the first one, and never sends the other one's token", async () => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
    const old = await openTab();
    expect(await old.accessToken(config)).toBe("token of ann@example.com");

    device.back = ben;
    await (await openTab()).currentAccount(config);
    expect(await old.accessToken(config)).toBe("");
    expect(reload).toHaveBeenCalledOnce();
    expect(await (await openTab()).currentAccount(config)).toEqual(ben);
  });

  it("leaves nobody signed in after signing out, from whichever tab", async () => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
    const old = await openTab();
    await old.currentAccount(config);
    device.accounts = [ann, ben];
    await old.signOut(config);
    expect(device.loggedOut).toEqual(["ann@example.com"]);
    expect(device.accounts).toEqual([]);
    expect(forgetAnswers.mock.calls).toEqual([["ben"]]);
    expect(await (await openTab()).currentAccount(config)).toBeNull();
  });
});

describe("switching account", () => {
  beforeEach(() => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
  });

  it("asks which account, and cancelling there keeps you signed in", async () => {
    await (await openTab()).signIn(config, "select_account");
    expect(device.login).toEqual(["select_account"]);

    await entraSays("access_denied");
    const back = await openTab();
    expect(await back.currentAccount(config)).toEqual(ann);
    expect(await (await openTab()).currentAccount(config)).toEqual(ann);
  });

  it("still shows Sign in when Entra refuses anything else", async () => {
    await (await openTab()).signIn(config, "select_account");
    await openTab().then((tab) => tab.currentAccount(config));

    await entraSays("access_denied");
    expect(await (await openTab()).currentAccount(config)).toBeNull();
  });
});
