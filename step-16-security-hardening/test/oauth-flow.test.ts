import { expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setupAuth, request } from "./fixtures";
import { companyClaim, userClaim } from "../src/auth";
import { MCP_SCOPES } from "../src/permissions";

it.each([
  { redirectUri: "http://localhost:6274/oauth/callback", fromChallenge: false },
  { redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect", fromChallenge: false },
  { redirectUri: "https://chatgpt.com/connector/oauth/test-connection_123", fromChallenge: false },
  { redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect", fromChallenge: true },
])("completes DCR, authorization, token, MCP and refresh with $redirectUri (challenge scopes: $fromChallenge)", async ({ redirectUri, fromChallenge }) => {
  await setupAuth();
  // This file uses real Better Auth key generation, not the public test key.
  await env.AUTH_DB.exec("DELETE FROM jwks;");
  const origin = "http://localhost:8787";
  const fetcher = async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("CF-Connecting-IP", "198.51.100.30");
    return exports.default.fetch(new Request(origin + path, { ...init, headers, redirect: "manual" }));
  };
  let requestedScope = "offline_access mcp:tools company:read";
  if (fromChallenge) {
    const discovery = await fetcher("/mcp", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(discovery.status).toBe(401);
    const scope = /\bscope="([^"]+)"/.exec(discovery.headers.get("WWW-Authenticate") ?? "")?.[1];
    expect(scope).toBe(["offline_access", ...MCP_SCOPES].join(" "));
    requestedScope = scope!;
  }
  const signup = await fetcher("/api/auth/sign-up/email", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ name: "New learner", email: "new@example.test", password: "test-only-password-12345" }),
  });
  expect(signup.status, await signup.clone().text()).toBe(200);
  const signupData = await signup.json<{ user: { id: string } }>();
  const userId = signupData.user.id;
  const cookie = signup.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  expect(cookie).toContain("session_token");
  const personal = await env.AUTH_DB.prepare('SELECT "organizationId", role FROM member WHERE "userId" = ?').bind(userId).first<{ organizationId: string; role: string }>();
  expect(personal?.role).toBe("admin");
  const registration = await fetcher("/api/auth/oauth2/register", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      client_name: "Test Inspector", redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    }),
  });
  expect(registration.status, await registration.clone().text()).toBeLessThan(300);
  const client = await registration.json<{ client_id: string }>();
  const verifier = "test-only-pkce-verifier-with-enough-random-looking-characters-123456789";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const query = new URLSearchParams({ client_id: client.client_id, response_type: "code", redirect_uri: redirectUri,
    resource: `${origin}/mcp`, scope: requestedScope, state: "test-state", code_challenge: challenge, code_challenge_method: "S256" });
  const authorize = await fetcher(`/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } });
  expect(authorize.status, await authorize.clone().text()).toBe(302);
  const consentLocation = new URL(authorize.headers.get("Location")!, origin);
  expect(consentLocation.pathname).toBe("/consent");
  const consent = await fetcher("/api/auth/oauth2/consent", {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ accept: true, oauth_query: consentLocation.search.slice(1) }),
  });
  expect(consent.status, await consent.clone().text()).toBe(200);
  const consentData = await consent.json<{ url: string }>();
  const callback = new URL(consentData.url);
  expect(callback.searchParams.get("state")).toBe("test-state");
  const code = callback.searchParams.get("code")!;
  expect(code).toBeTruthy();
  async function exchange(body: Record<string, string>) {
    const response = await fetcher("/api/auth/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: client.client_id, ...body }) });
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json<{ access_token: string; refresh_token: string; expires_in: number; scope: string }>();
  }
  const tokens = await exchange({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri, resource: `${origin}/mcp` });
  function claims(token: string): Record<string, unknown> {return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));}
  expect(tokens.expires_in).toBe(300);
  expect(Number(claims(tokens.access_token).exp) - Number(claims(tokens.access_token).iat)).toBe(300);
  expect(new Set(tokens.scope.split(" "))).toEqual(new Set(requestedScope.split(" ")));
  expect(typeof tokens.refresh_token).toBe("string");
  expect(tokens.refresh_token.length).toBeGreaterThan(0);
  expect(claims(tokens.access_token)[companyClaim]).toBe(personal!.organizationId);
  expect(claims(tokens.access_token)[userClaim]).toBe(userId);
  const audience = claims(tokens.access_token).aud;
  // The hardened provider is OAuth-only: no second UserInfo audience.
  expect(audience).toBe(`${origin}/mcp`);
  expect((await request("tools/list", {}, tokens.access_token)).status).toBe(200);
  expect((await request('tools/call', { name: 'list_my_companies', arguments: {} }, tokens.access_token)).status).toBe(200);
  if (fromChallenge) {
    // Consenting to company:admin does not grant the live database admin role.
    await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE "userId" = ?').bind("member", userId).run();
    const denied = await request('tools/call', { name: 'invite_member', arguments: { email: 'outsider@example.test' } }, tokens.access_token);
    expect((await denied.json<{ result: { isError?: boolean } }>()).result.isError).toBe(true);
    expect((await env.AUTH_DB.prepare('SELECT count(*) AS n FROM invitation').first<{ n: number }>())?.n).toBe(0);
  } else {
    expect((await request('tools/call', { name: 'invite_member', arguments: { email: 'outsider@example.test' } }, tokens.access_token)).status).toBe(403);
  }
  await env.AUTH_DB.prepare('INSERT INTO member (id, "userId", "organizationId", role, "createdAt") VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), userId, "company-2", "member", Date.now()).run();
  await env.AUTH_DB.prepare('UPDATE session SET "activeOrganizationId" = ? WHERE "userId" = ?').bind("company-2", userId).run();
  const refreshed = await exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, resource: `${origin}/mcp` });
  expect(refreshed.expires_in).toBe(300);
  expect(new Set(refreshed.scope.split(" "))).toEqual(new Set(requestedScope.split(" ")));
  expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
  expect(claims(refreshed.access_token)[companyClaim]).toBe(personal!.organizationId);
  expect(claims(refreshed.access_token).aud).toBe(`${origin}/mcp`);
  expect((await request("tools/list", {}, refreshed.access_token)).status).toBe(200);
}, 30000);
