import { runInDurableObject } from "cloudflare:test";
import { tenantKey, tenantObjectName } from "../src/tenant";
import { env, exports } from "cloudflare:workers";
import schema from "../migrations/0001_auth.sql?raw";
import rateLimitSchema from "../migrations/0002_rate_limit.sql?raw";
import tenantsSchema from "../migrations/0003_tenants.sql?raw";
import { companyClaim, userClaim } from "../src/auth";
import { MCP_SCOPES } from '../src/permissions';

let keys: CryptoKeyPair;
let migrated = false;
export function setupAuth(): Promise<void> {
  return setupAuthFor(["company-1", "company-2"]);
}

export async function setupAuthFor(orgIds: string[]): Promise<void> {
  if (!migrated) {
    await env.AUTH_DB.exec(schema.replace(/\r?\n/g, " "));
    await env.AUTH_DB.exec(rateLimitSchema);
    await env.AUTH_DB.exec(tenantsSchema.replace(/\r?\n/g, " "));
    keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey);
    await env.AUTH_DB.prepare('INSERT INTO jwks (id, "publicKey", "privateKey", "createdAt", alg, crv) VALUES (?, ?, ?, ?, ?, ?)')
      .bind("test-key", JSON.stringify(publicKey), "unused-test-placeholder", Date.now(), "EdDSA", "Ed25519").run();
    migrated = true;
  }
  await env.AUTH_DB.exec('DELETE FROM "rateLimit";');
  await env.AUTH_DB.exec('DELETE FROM member; DELETE FROM invitation; DELETE FROM oauthConsent; DELETE FROM oauthAccessToken; DELETE FROM oauthRefreshToken; DELETE FROM oauthClientResource; DELETE FROM oauthClient; DELETE FROM account; DELETE FROM session; DELETE FROM "user"; DELETE FROM organization; DELETE FROM verification;');
  for (const userId of ["user-a", "user-b"]) {
    await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)')
      .bind(userId, userId, `${userId}@example.test`, Date.now(), Date.now()).run();
  }
  for (const orgId of orgIds) {
    // setupAuthFor creates a fresh company for each case. Its local Durable
    // Object survives D1 resets, so clear the prior case's receipts and meter.
    await runInDurableObject(env.COMPANY_USAGE.getByName(tenantKey({orgId})), async (_instance, state) => {
      state.storage.sql.exec('DELETE FROM charges');
      state.storage.sql.exec('DELETE FROM meter');
    });
    for (const userId of ['user-a', 'user-b']) {
      await runInDurableObject(env.USER_STATE.getByName(tenantObjectName({ orgId, userId })), async (_instance, state) => { await state.storage.deleteAll(); });
    }
    await env.AUTH_DB.prepare('INSERT INTO organization (id, name, slug, "createdAt") VALUES (?, ?, ?, ?)')
      .bind(orgId, orgId, orgId, Date.now()).run();
    for (const userId of ["user-a", "user-b"]) {
      await env.AUTH_DB.prepare('INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, ?, ?)')
        .bind(`${orgId}-${userId}`, orgId, userId, userId === "user-a" ? "admin" : "member", Date.now()).run();
    }
  }
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export async function token(userId = "user-a", orgId = "company-1", overrides: Record<string, unknown> = {}, typ = "at+jwt"): Promise<string> {
  const encoder = new TextEncoder();
  const now = Math.floor(Date.now() / 1000);
  const head = base64url(encoder.encode(JSON.stringify({ alg: "EdDSA", kid: "test-key", typ })));
  const body = base64url(encoder.encode(JSON.stringify({
    iss: "http://localhost:8787/api/auth", aud: "http://localhost:8787/mcp", sub: userId,
    client_id: "test-client", azp: "test-client", jti: crypto.randomUUID(), iat: now, exp: now + 300,
    scope: MCP_SCOPES.join(' '), [companyClaim]: orgId, [userClaim]: userId, ...overrides,
  })));
  const signature = await crypto.subtle.sign("Ed25519", keys.privateKey, encoder.encode(`${head}.${body}`));
  return `${head}.${body}.${base64url(new Uint8Array(signature))}`;
}

export async function request(method: string, params: Record<string, unknown> = {}, bearer: string | null = null, capabilities: Record<string, unknown> = {}): Promise<Response> {
  return exports.default.fetch(new Request("http://localhost:8787/mcp", {
    method: "POST",
    headers: {
      Host: "localhost:8787",
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method,
      ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : typeof params.uri === "string" ? { "Mcp-Name": params.uri } : typeof params.taskId === "string" ? { "Mcp-Name": params.taskId } : {}),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {
      ...params, _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { name: "auth-test", version: "1.0" },
        "io.modelcontextprotocol/clientCapabilities": capabilities,
      },
    } }),
  }));
}

// Explicitly simulate the human approval step in inherited behavior tests.
// Security tests use raw request() so they never acquire implicit approval.
export async function approvedRequest(method: string, params: Record<string, unknown> = {}, bearer: string | null = null, capabilities: Record<string, unknown> = {}): Promise<Response> {
  const first = await request(method, params, bearer, capabilities);
  if (!['tools/call','tasks/cancel'].includes(method) || first.status !== 200) return first;
  try {
    const body = await first.clone().json<{ result?: { content?: { text?: string }[] } }>();
    const text = body.result?.content?.[0]?.text;
    const pending = text ? JSON.parse(text) as { confirmationRequired?: boolean; confirmationToken?: string; requiredText?: string } : {};
    if (!pending.confirmationRequired || !pending.confirmationToken || !pending.requiredText) return first;
    const fields = { confirmationToken: pending.confirmationToken, confirmationText: pending.requiredText };
    return request(method, method === 'tools/call' ? { ...params, arguments: { ...(params.arguments as object), ...fields } } : { ...params, ...fields }, bearer, capabilities);
  } catch { return first; }
}
