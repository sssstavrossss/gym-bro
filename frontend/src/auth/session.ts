import {
  AuthError,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
  type AuthenticationResult,
} from "@azure/msal-browser";
import { forgetAnswers } from "../offline/cache";
import {
  authStartup,
  blockSilentSignIn,
  clearExplicitLogout,
  clearSilentSignInBlock,
  hasExplicitLogout,
  isSilentSignInStop,
  markExplicitLogout,
  markSwitching,
  silentSignInBlocked,
  takeSwitching,
} from "./startup";
import { msalSettings, type PublicConfig } from "./publicConfig";

type BuiltClient = {
  app: PublicClientApplication;
  /** Who this tab opened as. Another tab can switch account, and this one never sends that one's token. */
  account: AccountInfo | null;
  redirectError: unknown;
  /** The account picker came back with an error nobody asked for, so the first account stayed. */
  switchFailed: boolean;
};

let clientPromise: Promise<BuiltClient> | null = null;
let silentAttempted = false;
/** This tab is on its way out, so nothing may reload it. */
let signingOut = false;
/** The trip to Entra for a sign-in that can't renew itself. Calls share it: a second one would undo the first. */
let renewing: Promise<void> | null = null;

async function clientFor(config: PublicConfig, redirectUri: string): Promise<BuiltClient> {
  clientPromise ??= createClient(config, redirectUri);
  return clientPromise;
}

async function createClient(config: PublicConfig, redirectUri: string): Promise<BuiltClient> {
  const settings = msalSettings(config, redirectUri);
  const app = new PublicClientApplication({
    auth: settings.auth,
    cache: settings.cache,
  });
  await app.initialize();

  // After Entra redirects back, this redeems the authorization code (PKCE)
  // and must run on every page load, including ones that are not a redirect.
  let result: AuthenticationResult | null = null;
  let redirectError: unknown = null;
  try {
    result = await app.handleRedirectPromise();
  } catch (error) {
    redirectError = error;
  }
  // Coming back takes two page loads and the first one leaves without an answer, so the mark waits for the second.
  const switching = takeSwitching(sessionStorage);
  let switchFailed = false;
  // No other account was picked, so whoever was signed in still is.
  if (switching && redirectError !== null && app.getActiveAccount()) {
    switchFailed = !isCancel(redirectError);
    redirectError = null;
  }
  if (redirectError !== null && isRedirectStop(redirectError)) blockSilentSignIn(sessionStorage);
  const account = result?.account ?? app.getActiveAccount() ?? app.getAllAccounts()[0] ?? null;
  if (account) {
    app.setActiveAccount(account);
    await forgetOthers(app, account);
  }
  return { app, account, redirectError, switchFailed };
}

/** One account on a device at a time: any other one's tokens and kept answers go. What it still has to send stays. */
async function forgetOthers(app: PublicClientApplication, account: AccountInfo): Promise<void> {
  for (const other of app.getAllAccounts()) {
    if (other.homeAccountId === account.homeAccountId) continue;
    await app.clearCache({ account: other });
    await forgetAnswers(other.localAccountId);
  }
}

/** Someone said no at Entra, rather than something going wrong there. */
function isCancel(error: unknown): boolean {
  return error instanceof AuthError && error.errorCode === "access_denied";
}

function isRedirectStop(error: unknown): boolean {
  if (!(error instanceof AuthError)) return true;
  return isSilentSignInStop(error.errorCode, error.errorMessage || error.message);
}

export async function currentAccount(config: PublicConfig): Promise<AccountInfo | null> {
  const redirectUri = window.location.origin;
  const { app, account, redirectError } = await clientFor(config, redirectUri);
  const decision = authStartup({
    hasAccount: account !== null,
    explicitLogout: hasExplicitLogout(localStorage),
    redirectError: redirectError !== null,
    silentBlocked: silentSignInBlocked(sessionStorage),
  });
  if (decision === "use-account") return account;
  if (decision === "prompt-none" && !silentAttempted) {
    silentAttempted = true;
    try {
      await app.loginRedirect({
        scopes: msalSettings(config, redirectUri).scopes,
        prompt: "none",
      });
    } catch {
      blockSilentSignIn(sessionStorage);
    }
  }
  return null;
}

/** Whether this page load comes back from a switch that went wrong. Cancelling one isn't that. */
export async function switchFailed(config: PublicConfig): Promise<boolean> {
  return (await clientFor(config, window.location.origin)).switchFailed;
}

/** `select_account` asks someone signed in who to go on as. The account they leave is signed out on this device. */
export async function signIn(config: PublicConfig, prompt?: "select_account"): Promise<void> {
  clearExplicitLogout(localStorage);
  clearSilentSignInBlock(sessionStorage);
  const redirectUri = window.location.origin;
  const { app } = await clientFor(config, redirectUri);
  if (prompt) markSwitching(sessionStorage);
  try {
    await app.loginRedirect({ scopes: msalSettings(config, redirectUri).scopes, prompt });
  } catch (error) {
    // It never left, so the next trip to Entra isn't this switch coming back.
    takeSwitching(sessionStorage);
    throw error;
  }
}

export async function signOut(config: PublicConfig): Promise<void> {
  markExplicitLogout(localStorage);
  const { app, account } = await clientFor(config, window.location.origin);
  if (account) await forgetOthers(app, account);
  signingOut = true;
  try {
    await app.logoutRedirect({ account: account ?? undefined });
  } finally {
    signingOut = false;
  }
}

export async function accessToken(config: PublicConfig): Promise<string> {
  const redirectUri = window.location.origin;
  const { app, account } = await clientFor(config, redirectUri);
  if (!account) {
    throw new Error("Not signed in.");
  }
  if (!app.getAccount({ homeAccountId: account.homeAccountId })) {
    // Signed out or switched in another tab: open again as whoever is signed in now.
    // It throws like being offline does, so what this account still has to send waits for it.
    if (!signingOut) window.location.reload();
    throw new Error("Not signed in.");
  }

  const scopes = msalSettings(config, redirectUri).scopes;
  try {
    const result = await app.acquireTokenSilent({ account, scopes });
    return result.accessToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      renewing ??= app.acquireTokenRedirect({ account, scopes }).finally(() => { renewing = null; });
      await renewing;
      return "";
    }
    throw error;
  }
}
