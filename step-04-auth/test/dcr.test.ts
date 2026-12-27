import { beforeEach, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setupAuth } from "./fixtures";

beforeEach(setupAuth);

async function register(redirects: unknown, ip = "198.51.100.10", extra: Record<string, unknown> = {}, forwarded = "203.0.113.20") {
  return exports.default.fetch(new Request("http://localhost:8787/api/auth/oauth2/register", {
    method: "POST", headers: {
      "Content-Type": "application/json",
      // Only the deployed Cloudflare edge sets this. Tests emulate it explicitly.
      "CF-Connecting-IP": ip,
      "X-Forwarded-For": forwarded,
    },
    body: JSON.stringify({
      client_name: "DCR test client", redirect_uris: redirects,
      token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      ...extra,
    }),
  }));
}

it.each([
  "https://chatgpt.com/connector/oauth/test-connection_123",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://claude.ai/api/mcp/auth_callback",
  "http://localhost:6274/oauth/callback",
  "http://127.0.0.1:6274/oauth/callback",
  "http://[::1]:6274/oauth/callback",
])("registers an allowed callback %s", async (uri) => {
  const response = await register([uri]);
  expect(response.status, await response.clone().text()).toBe(201);
  const data = await response.json<{ client_id: string; redirect_uris: string[] }>();
  expect(data.client_id).toBeTruthy();
  expect(data.redirect_uris).toEqual([uri]);
});

it.each([
  "https://evil.example/oauth/callback",
  "https://other.example/api/mcp/auth_callback",
  "https://claude.ai.evil.example/api/mcp/auth_callback",
  "https://claude.ai/api/mcp/auth_callback/extra",
  "https://claude.ai:443/api/mcp/auth_callback",
  "https://claude.ai:444/api/mcp/auth_callback",
  "http://claude.ai/api/mcp/auth_callback",
  "https://claude.ai/api/mcp/auth_callback?next=https://evil.example",
  "https://claude.ai/api/mcp/auth_callback#fragment",
  "https://chatgpt.com.evil.example/connector/oauth/id",
  "https://chatgpt.com/connector/oauth/",
  "https://chatgpt.com/connector/oauth/id/extra",
  "https://chatgpt.com/connector/oauth/id?next=https://evil.example",
  "https://chatgpt.com/connector_platform_oauth_redirect/extra",
  "https://chatgpt.com/connector/other/../oauth/id",
  "https://chatgpt.com:444/connector/oauth/id",
  "https://user:pass@chatgpt.com/connector/oauth/id",
  "https://chatgpt.com/connector/oauth/id#fragment",
  "https://chatgpt.com/connector/oauth/id#",
  "http://chatgpt.com/connector/oauth/id",
  "http://192.168.1.10:6274/oauth/callback",
  "http://127.1:6274/oauth/callback",
  "http://localhost.evil.example:6274/oauth/callback",
  "http://user:pass@localhost:6274/oauth/callback",
  "https://localhost:6274/oauth/callback",
  "com.example.app:/oauth/callback",
  "not a URL",
])("refuses disallowed callback %s without saving a client", async (uri) => {
  const response = await register([uri]);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: "invalid_client_metadata" });
  expect((await env.AUTH_DB.prepare('SELECT count(*) AS count FROM "oauthClient"').first<{ count: number }>())!.count).toBe(0);
});

it("rejects a mixed allowlist, missing callbacks and disallowed logout redirects", async () => {
  const allowed = "https://chatgpt.com/connector_platform_oauth_redirect";
  for (const list of [[allowed, "https://evil.example/callback"],
    ["https://claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback"], [], null]) {
    expect((await register(list)).status).toBe(400);
  }
  expect((await register([allowed], undefined, { post_logout_redirect_uris: ["https://evil.example/logout"] })).status).toBe(400);
});

it("limits registration to ten requests per Cloudflare IP, ignoring spoofed X-Forwarded-For", async () => {
  const redirects = ["http://localhost:6274/oauth/callback"];
  for (let i = 0; i < 10; i++) {
    const response = await register(redirects, "198.51.100.10", {}, `203.0.113.${i + 1}`);
    expect(response.status, await response.clone().text()).toBe(201);
  }
  const limited = await register(redirects, "198.51.100.10", {}, "203.0.113.200");
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("X-Retry-After"))).toBeGreaterThan(0);
  expect(await limited.json()).toMatchObject({ message: "Too many requests. Please try again later." });
  expect((await register(redirects, "198.51.100.11")).status).toBe(201);
});

it("does not authorize an allowed but unregistered callback or a previously saved unsafe callback", async () => {
  const registration = await register(["https://chatgpt.com/connector_platform_oauth_redirect"]);
  const { client_id } = await registration.json<{ client_id: string }>();
  for (const uri of ["https://chatgpt.com/connector/oauth/not-registered", "https://evil.example/callback"]) {
    if (uri.includes("evil.example")) {
      // Emulate a client saved before the policy was introduced.
      await env.AUTH_DB.prepare('UPDATE "oauthClient" SET "redirectUris" = ? WHERE "clientId" = ?')
        .bind(JSON.stringify([uri]), client_id).run();
    }
    const query = new URLSearchParams({ client_id, redirect_uri: uri, response_type: "code", scope: "mcp:tools",
      resource: "http://localhost:8787/mcp", code_challenge: "test-only-challenge", code_challenge_method: "S256" });
    const response = await exports.default.fetch(new Request(`http://localhost:8787/api/auth/oauth2/authorize?${query}`, {
      redirect: "manual", headers: { "CF-Connecting-IP": "198.51.100.10" },
    }));
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get("Location")!);
    expect(destination.origin).toBe("http://localhost:8787");
    expect(destination.searchParams.get("error")).toBe("invalid_redirect");
  }
});
