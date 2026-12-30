import { createHash, randomBytes } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";

/** An app that asks to connect, by what it says about itself. */
export interface AskingApp {
  client_id: string;
  redirect_uri: string;
}

export const CLAUDE: AskingApp = { client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata", redirect_uri: "https://claude.ai/api/mcp/auth_callback" };

/** The address someone gives their AI. */
export async function addressFor(request: APIRequestContext, oid: string): Promise<string> {
  return (await (await request.get("/api/ai/sign-in", { headers: { "X-Test-Oid": oid, "X-Test-Name": "Test User" } })).json()).address;
}

/** The link an app sends the browser to, and what it keeps to swap the code with. */
export function askLink(app: AskingApp, resource: string) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    response_type: "code", ...app, state: "the-app-s-own", resource,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  });
  return { verifier, path: `/connect?${query}` };
}
