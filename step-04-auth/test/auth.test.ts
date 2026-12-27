import { beforeEach, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setupAuth, request, token } from "./fixtures";
import { companyClaim } from "../src/auth";

beforeEach(setupAuth);

async function call(name: string, args: Record<string, unknown>, bearer: string) {
  const response = await request("tools/call", { name, arguments: args }, bearer);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json<{ result: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> } }>()).result;
}

it("returns 401 with protected-resource discovery for no token", async () => {
  const response = await request("tools/list");
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain('resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource');
});

it.each([
  ["another audience", { aud: "https://other.example/mcp" }, "at+jwt"],
  ["another issuer", { iss: "https://other.example/auth" }, "at+jwt"],
  ["expired", { exp: 1 }, "at+jwt"],
  ["future not-before", { nbf: 9999999999 }, "at+jwt"],
  ["missing company", { [companyClaim]: null }, "at+jwt"],
  ["session JWT", {}, "JWT"],
] as const)("refuses %s tokens", async (_, changes, typ) => {
  const response = await request("tools/list", {}, await token("user-a", "company-1", changes, typ));
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata");
});

it("refuses invalid signatures and opaque tokens", async () => {
  const valid = await token();
  const [head, body, signature] = valid.split(".");
  for (const bad of [`${head}.${body}.${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`, "invalid-token"]) {
    expect((await request("tools/list", {}, bad)).status).toBe(401);
  }
});

it.each([["user-b", "company-1"], ["user-a", "company-2"]])("isolates notes and resources from %s in %s", async (otherUser, otherCompany) => {
  const owner = await token();
  const other = await token(otherUser, otherCompany);
  const created = await call("create_note", { title: "Private", content: "Owner only" }, owner);
  const note = created.structuredContent!.note as { id: string };
  for (const action of ["get_note", "delete_note"]) {
    expect((await call(action, { id: note.id }, other)).isError).toBe(true);
  }
  const list = await call("list_notes", {}, other);
  expect(list.structuredContent!.notes).toEqual([]);
  const resources = await request("resources/list", {}, other);
  expect((await resources.json<{ result: { resources: unknown[] } }>()).result.resources).toEqual([]);
  const read = await request("resources/read", { uri: `note://${note.id}` }, other);
  expect((await read.json<{ error: unknown }>()).error).toBeDefined();
  expect((await call("get_note", { id: note.id }, owner)).isError).not.toBe(true);
  expect(await env.NOTES.get(`org:company-1:user:user-a:note:${note.id}`)).not.toBeNull();
});

it("checks admin role on each call, including demotion and membership removal", async () => {
  const admin = await token();
  const member = await token("user-b");
  const denied = await call("list_company_members", {}, member);
  expect(denied.isError).toBe(true);
  expect(denied.content[0].text).toContain("403 Forbidden");
  const allowed = await call("list_company_members", {}, admin);
  expect(allowed.isError).not.toBe(true);
  expect(allowed.structuredContent!.members).toHaveLength(2);
  const members = allowed.structuredContent!.members as { userId: string; role: string }[];
  const memberText = allowed.content.map(({ text }) => text).join("\n");
  expect(memberText.split("\n")).toHaveLength(members.length);
  for (const member of members) {
    expect(memberText).toContain(`User ID: ${member.userId} | Role: ${member.role}`);
  }
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE "userId" = ? AND "organizationId" = ?').bind("member", "user-a", "company-1").run();
  expect((await call("list_company_members", {}, admin)).isError).toBe(true);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE "userId" = ? AND "organizationId" = ?').bind("user-a", "company-1").run();
  expect((await request("tools/list", {}, admin)).status).toBe(403);
});

it("serves discovery JSON and rejects untrusted browser origins", async () => {
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server/api/auth"]) {
    const response = await exports.default.fetch(new Request(`http://localhost:8787${path}`));
    expect(response.status, await response.clone().text()).toBe(200);
    const data = await response.json<Record<string, unknown>>();
    if (path.includes("protected-resource")) expect(data.resource).toBe("http://localhost:8787/mcp");
    else {
      expect(data.client_id_metadata_document_supported).not.toBe(true);
      expect(data.registration_endpoint).toBe("http://localhost:8787/api/auth/oauth2/register");
      expect(data.code_challenge_methods_supported).toContain("S256");
    }
  }
  expect((await exports.default.fetch(new Request("http://localhost:8787/mcp", { headers: { Origin: "https://evil.example" } }))).status).toBe(403);
});
