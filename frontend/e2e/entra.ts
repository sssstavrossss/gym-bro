import type { Page } from "@playwright/test";

/** Someone with an account at Entra. */
export interface Person {
  oid: string;
  name: string;
}

const HOST = "https://contoso.ciamlogin.com";
const TENANT = "tenant-id";
const CONFIG = {
  tenantSubdomain: "contoso", tenantId: TENANT, spaClientId: "spa-id", apiClientId: "api-id", apiScope: "api://api-id/access_as_user",
};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };

const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * Entra as the app sees it, so a spec runs the real sign-in library: its redirects, its checks and what it keeps. Each
 * trip there comes straight back with `answer`: who signed in, or the error Entra gives. The app's calls then reach the
 * API as that person. Needs `serviceWorkers: "block"`.
 */
export async function standInForEntra(page: Page) {
  const entra = {
    answer: "access_denied" as Person | string,
    /** Nobody gets through to it. */
    down: false,
    /** What asking for tokens answers instead of tokens. */
    tokenError: "",
    /** Every trip to Entra that showed something, by its `prompt`. */
    trips: [] as (string | null)[],
  };
  const people = new Map<string, { person: Person; nonce: string }>();

  await page.route("**/config.json", (route) => route.fulfill({ json: CONFIG }));
  await page.route("**/api/**", async (route) => {
    const token = (await route.request().headerValue("authorization"))?.replace("Bearer ", "") ?? "";
    const person = people.get(token)?.person;
    await route.continue({ headers: { ...route.request().headers(), ...(person && { "X-Test-Oid": person.oid, "X-Test-Name": person.name }) } });
  });
  await page.route(`${HOST}/**`, async (route) => {
    if (entra.down) return route.abort();
    const url = new URL(route.request().url());
    const at = `${HOST}/${TENANT}`;
    if (url.pathname.endsWith("/openid-configuration")) {
      return route.fulfill({
        headers: CORS,
        json: { issuer: `${at}/v2.0`, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, end_session_endpoint: `${at}/logout`, jwks_uri: `${at}/keys` },
      });
    }
    if (url.pathname.endsWith("/authorize")) {
      const query = url.searchParams;
      const prompt = query.get("prompt");
      const answer = prompt === "none" ? "login_required" : entra.answer;
      if (prompt !== "none") entra.trips.push(prompt);
      const back = new URLSearchParams({ state: query.get("state") ?? "" });
      if (typeof answer === "string") {
        back.set("error", answer);
        back.set("error_description", `Entra said ${answer}.`);
      } else {
        const code = `${answer.oid}-${people.size}`;
        people.set(code, { person: answer, nonce: query.get("nonce") ?? "" });
        back.set("code", code);
      }
      // As far away as the real one, so a second tap lands before the page is gone.
      await new Promise((resolve) => setTimeout(resolve, 400));
      return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(`${query.get("redirect_uri")}#${back}`)})</script>` });
    }
    if (url.pathname.endsWith("/token")) {
      const code = new URLSearchParams(route.request().postData() ?? "").get("code") ?? "";
      const found = people.get(code);
      if (entra.tokenError || !found) return route.fulfill({ status: 400, headers: CORS, json: { error: entra.tokenError || "invalid_grant", error_description: "No." } });
      const { person, nonce } = found;
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: `${at}/v2.0`, aud: CONFIG.spaClientId, iat: now, nbf: now, exp: now + 3600, oid: person.oid, sub: person.oid, tid: TENANT, name: person.name, preferred_username: `${person.oid}@example.com`, nonce, ver: "2.0" };
      return route.fulfill({
        headers: CORS,
        json: {
          token_type: "Bearer", scope: `${CONFIG.apiScope} openid profile offline_access`, expires_in: 3600, ext_expires_in: 3600,
          access_token: code, refresh_token: `refresh-${code}`, id_token: `${encoded({ alg: "none", typ: "JWT" })}.${encoded(claims)}.unsigned`,
          client_info: encoded({ uid: person.oid, utid: TENANT }),
        },
      });
    }
    return route.fulfill({ contentType: "text/html", body: "<title>Entra</title>" });
  });
  return entra;
}
