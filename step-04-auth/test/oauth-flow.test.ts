import { expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setupAuth, request } from "./fixtures";
import { companyClaim, userClaim } from "../src/auth";

it.each([
  "http://localhost:6274/oauth/callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://chatgpt.com/connector/oauth/test-connection_123",
  "https://claude.ai/api/mcp/auth_callback",
])("completes DCR, authorization, token, MCP and refresh with %s", async (redirectUri) => {
  await setupAuth();
  // This file uses real Better Auth key generation, not the public test key.
  await env.AUTH_DB.exec("DELETE FROM jwks;");
  const origin = "http://localhost:8787";
  const fetcher = async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("CF-Connecting-IP", "198.51.100.30");
    return exports.default.fetch(new Request(origin + path, { ...init, headers, redirect: "manual" }));
  };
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
    resource: `${origin}/mcp`, scope: "openid offline_access mcp:tools", state: "test-state", code_challenge: challenge, code_challenge_method: "S256" });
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
    return response.json<{ access_token: string; refresh_token: string }>();
  }
  const tokens = await exchange({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri, resource: `${origin}/mcp` });
  function claims(token: string): Record<string, unknown> {return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));}
  expect(claims(tokens.access_token)[companyClaim]).toBe(personal!.organizationId);
  expect(claims(tokens.access_token)[userClaim]).toBe(userId);
  const audience = claims(tokens.access_token).aud;
  // OIDC also adds the userinfo resource; RFC JWT audiences may be arrays.
  expect(Array.isArray(audience) ? audience : [audience]).toContain(`${origin}/mcp`);
  expect((await request("tools/list", {}, tokens.access_token)).status).toBe(200);
  await env.AUTH_DB.prepare('INSERT INTO member (id, "userId", "organizationId", role, "createdAt") VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), userId, "company-2", "member", Date.now()).run();
  // A second connection must ask which membership to use, even with a valid session.
  const reconnect = await fetcher(`/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } });
  expect(reconnect.status).toBe(302);
  const picker = new URL(reconnect.headers.get("Location")!, origin);
  expect(picker.pathname).toBe("/select-company");
  const post = (path: string, body: Record<string, unknown>) => fetcher("/api/auth" + path, {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ ...body, oauth_query: picker.search.slice(1) }),
  });
  expect([400, 403]).toContain((await post("/organization/set-active", { organizationId: "company-1" })).status);
  expect((await post("/organization/set-active", { organizationId: "company-2" })).status).toBe(200);
  const continued = await post("/oauth2/continue", { postLogin: true });
  expect(continued.status).toBe(200);
  const next = new URL((await continued.json<{ url: string }>()).url, origin);
  expect(next.pathname).toBe("/consent");
  const approval = await fetcher("/api/auth/oauth2/consent", {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ accept: true, oauth_query: next.search.slice(1) }),
  });
  expect(approval.status).toBe(200);
  const selectedCallback = new URL((await approval.json<{ url: string }>()).url);
  const selected = await exchange({ grant_type: "authorization_code", code: selectedCallback.searchParams.get("code")!,
    code_verifier: verifier, redirect_uri: redirectUri, resource: `${origin}/mcp` });
  expect(claims(selected.access_token)[companyClaim]).toBe("company-2");
  expect((await request("tools/list", {}, selected.access_token)).status).toBe(200);
  // The first connection retains its original company on refresh.
  const refreshed = await exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, resource: `${origin}/mcp` });
  expect(claims(refreshed.access_token)[companyClaim]).toBe(personal!.organizationId);
  expect((await request("tools/list", {}, refreshed.access_token)).status).toBe(200);
}, 30000);
