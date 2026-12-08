import { beforeEach, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { companyClaim } from "../src/auth";
import { setupAuth, token } from "./fixtures";

beforeEach(setupAuth);

type ToolResult = { isError?: boolean; structuredContent?: { note?: { id: string }; notes?: unknown[] }; content: { text: string }[] };
type Reply<T> = { result?: T; error?: { code: number; message: string } };

// Deliberately do not use the modern request fixture: Inspector's legacy
// initialize has no per-request _meta, and subsequent POSTs use the old header.
async function legacyRequest(method: string, params: Record<string, unknown> = {}, bearer?: string): Promise<Response> {
  return exports.default.fetch(new Request("http://localhost:8787/mcp", {
    method: "POST",
    headers: {
      Host: "localhost:8787", "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      ...(method === "initialize" ? {} : { "MCP-Protocol-Version": "2025-11-25" }),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: method === "initialize" ? {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "inspector-probe", version: "2.18.0" },
    } : params }),
  }));
}

async function reply<T>(response: Response): Promise<Reply<T>> {
  const body = await response.text();
  expect(response.status, body).toBe(200);
  const data = response.headers.get("Content-Type")?.includes("text/event-stream")
    ? body.split("\n").find((line) => line.startsWith("data: "))?.slice(6) : body;
  expect(data).toBeTruthy();
  return JSON.parse(data!) as Reply<T>;
}

async function call(name: string, args: Record<string, unknown>, bearer: string): Promise<ToolResult> {
  const message = await reply<ToolResult>(await legacyRequest("tools/call", { name, arguments: args }, bearer));
  expect(message.error).toBeUndefined();
  expect(message.result).toBeDefined();
  return message.result!;
}

it("accepts authenticated Inspector 2025-11-25 initialize and tools/list POSTs without modern metadata", async () => {
  const bearer = await token();
  const initialized = await reply<{ protocolVersion: string }>(await legacyRequest("initialize", {}, bearer));
  expect(initialized.error).toBeUndefined();
  expect(initialized.result?.protocolVersion).toBe("2025-11-25");
  const listed = await reply<{ tools: { name: string }[] }>(await legacyRequest("tools/list", {}, bearer));
  expect(listed.error).toBeUndefined();
  expect(listed.result?.tools.map(({ name }) => name).sort()).toEqual([
    "create_note", "delete_note", "get_note", "list_company_members", "list_notes",
  ]);
});

it.each(["initialize", "tools/list"])("keeps token, audience and company checks before legacy %s dispatch", async (method) => {
  const rejected = [
    undefined,
    "not-a-valid-token",
    await token("user-a", "company-1", { exp: 1 }),
    await token("user-a", "company-1", { aud: "https://other.example/mcp" }),
    await token("user-a", "company-1", { [companyClaim]: null }),
  ];
  for (const bearer of rejected) {
    const response = await legacyRequest(method, {}, bearer);
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata");
  }
  // A real signed token for a company without a current membership still fails.
  await env.AUTH_DB.prepare('DELETE FROM member WHERE "userId" = ? AND "organizationId" = ?')
    .bind("user-a", "company-2").run();
  expect((await legacyRequest(method, {}, await token("user-a", "company-2"))).status).toBe(403);
});

it.each([["user-b", "company-1"], ["user-a", "company-2"]])("keeps legacy note access isolated from %s in %s", async (otherUser, otherCompany) => {
  const owner = await token();
  const other = await token(otherUser, otherCompany);
  const created = await call("create_note", { title: "Private legacy note", content: "Only the owner in company 1" }, owner);
  expect(created.isError).not.toBe(true);
  const id = created.structuredContent!.note!.id;
  for (const name of ["get_note", "delete_note"]) expect((await call(name, { id }, other)).isError).toBe(true);
  expect((await call("list_notes", {}, other)).structuredContent?.notes).toEqual([]);
  const resources = await reply<{ resources: unknown[] }>(await legacyRequest("resources/list", {}, other));
  expect(resources.result?.resources).toEqual([]);
  const read = await reply<unknown>(await legacyRequest("resources/read", { uri: `note://${id}` }, other));
  expect(read.error).toBeDefined();
  expect((await call("get_note", { id }, owner)).isError).not.toBe(true);
});

it("rechecks company admin permissions on legacy tool calls", async () => {
  expect((await call("list_company_members", {}, await token("user-b"))).isError).toBe(true);
  const bearer = await token();
  expect((await call("list_company_members", {}, bearer)).isError).not.toBe(true);
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE "userId" = ? AND "organizationId" = ?')
    .bind("member", "user-a", "company-1").run();
  const demoted = await call("list_company_members", {}, bearer);
  expect(demoted.isError).toBe(true);
  expect(demoted.content[0].text).toContain("403 Forbidden");
});
