import { beforeEach, describe, expect, it, vi } from "vitest";

type Account = { homeAccountId: string; localAccountId: string; username: string };

/** What the browser keeps for every tab, as MSAL shares it through localStorage. */
const device = vi.hoisted(() => ({
  accounts: [] as Account[],
  active: null as string | null,
  /** What coming back from Entra gives this page load. */
  back: null as Account | Error | null,
  /** This load goes on to the page that asked, before it has an answer. */
  leaving: false,
  login: [] as (string | undefined)[],
  /** The sign-in page can't be opened. */
  stuck: false,
  loggedOut: [] as (string | undefined)[],
  /** Settles when signing out does, without leaving the page. */
  signedOut: Promise.resolve(),
  /** The sign-in is too old to renew without the person. */
  expired: false,
  /** Trips to Entra to renew it. */
  renewals: 0,
  /** Settles when such a trip fails. One that works leaves the page. */
  renewed: Promise.resolve(),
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
      if (device.leaving) await new Promise(() => {});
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
      if (device.expired) throw new InteractionRequiredAuthError("login_required");
      return { accessToken: `token of ${account.username}` };
    }
    async acquireTokenRedirect() {
      device.renewals += 1;
      await device.renewed;
    }
    async loginRedirect({ prompt }: { prompt?: string }) {
      if (device.stuck) throw new AuthError("network_error");
      device.login.push(prompt);
    }
    async logoutRedirect({ account }: { account?: Account }) {
      device.loggedOut.push(account?.username);
      if (account) await this.clearCache({ account });
      await device.signedOut;
    }
  }
  return { AuthError, InteractionRequiredAuthError, PublicClientApplication };
});

const forgetAnswers = vi.hoisted(() => vi.fn(async (_account: string) => {}));
vi.mock("../src/offline/cache", () => ({ forgetAnswers, updateAnswer: async () => null }));
vi.mock("../src/state/connection", () => ({ noteAnswer() {}, noteNoAnswer() {} }));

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
  Object.assign(device, { accounts: [], active: null, back: null, leaving: false, login: [], stuck: false, loggedOut: [], signedOut: Promise.resolve(), expired: false, renewals: 0, renewed: Promise.resolve() });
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
    await expect(old.accessToken(config)).rejects.toThrow("Not signed in.");
    expect(reload).toHaveBeenCalledOnce();
    expect(await (await openTab()).currentAccount(config)).toEqual(ben);
  });

  it("keeps what the first one still has to send, as when offline", async () => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      asked.push(path);
      return Response.json(path === "/config.json" ? config : {});
    });
    await openTab();
    const api = await import("../src/api");
    await api.putSettings({});
    expect(asked).toEqual(["/config.json", "/api/profile/settings"]);

    device.accounts = [ben];
    await expect(api.putSettings({})).rejects.toBeInstanceOf(api.ServerUnreachable);
    expect(asked).toHaveLength(2);
  });

  it("doesn't reload a tab that is signing out", async () => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
    let failed = (_: Error) => {};
    device.signedOut = new Promise((_, reject) => (failed = reject));
    const tab = await openTab();
    await tab.currentAccount(config);
    const leaving = tab.signOut(config);
    await vi.waitFor(() => expect(device.accounts).toEqual([]));
    await expect(tab.accessToken(config)).rejects.toThrow("Not signed in.");
    expect(reload).not.toHaveBeenCalled();

    failed(new Error("offline"));
    await expect(leaving).rejects.toThrow("offline");
    await expect(tab.accessToken(config)).rejects.toThrow("Not signed in.");
    expect(reload).toHaveBeenCalledOnce();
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

describe("a sign-in too old to renew by itself", () => {
  it("goes to Entra once for all the calls that need it, and again after a trip that failed", async () => {
    device.accounts = [ann];
    device.active = ann.homeAccountId;
    device.expired = true;
    let failed = (_: Error) => {};
    device.renewed = new Promise((_, reject) => (failed = reject));
    const tab = await openTab();
    const both = Promise.allSettled([tab.accessToken(config), tab.accessToken(config)]);
    await vi.waitFor(() => expect(device.renewals).toBeGreaterThan(0));
    failed(new Error("offline"));
    expect((await both).map((call) => call.status)).toEqual(["rejected", "rejected"]);
    expect(device.renewals).toBe(1);

    device.renewed = Promise.resolve();
    await tab.accessToken(config);
    expect(device.renewals).toBe(2);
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
    expect(await back.switchFailed(config)).toBe(false);
    expect(await (await openTab()).currentAccount(config)).toEqual(ann);
  });

  it("keeps you signed in when it goes wrong at Entra, and says so once", async () => {
    await (await openTab()).signIn(config, "select_account");
    await entraSays("server_error");
    const back = await openTab();
    expect(await back.currentAccount(config)).toEqual(ann);
    expect(await back.switchFailed(config)).toBe(true);
    expect(await (await openTab()).switchFailed(config)).toBe(false);
  });

  it("has nothing to say once another account is picked", async () => {
    await (await openTab()).signIn(config, "select_account");
    device.back = ben;
    const back = await openTab();
    expect(await back.currentAccount(config)).toEqual(ben);
    expect(await back.switchFailed(config)).toBe(false);
  });

  it("is over when the picker never opened, so a later refusal shows Sign in", async () => {
    device.stuck = true;
    const tab = await openTab();
    await expect(tab.signIn(config, "select_account")).rejects.toThrow("network_error");

    await entraSays("login_required");
    expect(await (await openTab()).currentAccount(config)).toBeNull();
  });

  it("knows it was cancelled on the second of the two page loads that coming back takes", async () => {
    await (await openTab()).signIn(config, "select_account");
    device.leaving = true;
    void (await openTab()).currentAccount(config);
    await new Promise((resolve) => setTimeout(resolve));
    device.leaving = false;

    await entraSays("access_denied");
    expect(await (await openTab()).currentAccount(config)).toEqual(ann);
  });

  it("still shows Sign in when Entra refuses anything else", async () => {
    await (await openTab()).signIn(config, "select_account");
    await openTab().then((tab) => tab.currentAccount(config));

    await entraSays("access_denied");
    expect(await (await openTab()).currentAccount(config)).toBeNull();
  });
});
