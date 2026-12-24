import { beforeEach, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { setupAuth, request, token } from "./fixtures";
import { companyClaim } from "../src/auth";

beforeEach(setupAuth);

it("denies unknown tools, batch requests and forged confirmation state",async()=>{
  const bearer=await token();
  expect((await request('tools/call',{name:'unsupported'},bearer)).status).toBe(400);
  const response=await exports.default.fetch(new Request('http://localhost:8787/mcp',{
    method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
    body:JSON.stringify([{method:'tools/list'}]),
  }));
  expect(response.status).toBe(400);
  const forged=await request('tools/call',{name:'adjust_stock',arguments:{
    productId:'box',delta:1,reason:'audit',operationKey:crypto.randomUUID(),
    confirmationToken:'forged',confirmationText:'CONFIRM-12345678',
  }},bearer);
  expect(await forged.json()).toMatchObject({result:{isError:true}});
});


it("returns 401 with protected-resource discovery for no token", async () => {
  const response = await request("tools/list");
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain('resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource');
});

it("accepts inventory tool discovery for a verified member", async () => {
  const response = await request("tools/list", {}, await token());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { tools: expect.any(Array) } });
});

it.each([
  ["mixed audience", { aud: ["http://localhost:8787/mcp","https://other.example/mcp"] }, "at+jwt"],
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


it("rechecks manager role and membership for each call", async () => {
  const admin = await token();
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE userId = ? AND organizationId = ?').bind("staff", "user-a", "company-1").run();
  expect((await request("tools/call", { name: "adjust_stock" }, admin)).status).toBe(403);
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
