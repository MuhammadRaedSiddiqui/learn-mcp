import { beforeEach, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { approvedRequest as request, setupAuthFor, token } from "../fixtures";
import { resolveTenant, tenantKey } from "../../src/tenant";
import { forTenant } from "../../src/postgres";

const a = "tenancy-shared";
const b = "tenancy-enterprise";
const settingsA = { currency: "USD", fiscalYearStart: 2, salesThreshold: 125.5 };
const settingsB = { currency: "PKR", fiscalYearStart: 7, salesThreshold: 8500.25 };
const baseOrder = { customerId: 701, orderedOn: "2026-09-30", items: [{ productId: 701, quantity: 1 }] };
const period = {from:'2025-01-01',to:'2025-03-31'};
const tools = {
  get_sales_overview:period,
  get_sales_forecast:period,
  compare_sales_periods:period,
  get_product_performance:{...period,metric:'units'},
  list_my_imports:{},
  list_recent_events: {},
  configure_sales_threshold: {thresholdMinor:100000},
  event_test_subscriber: {action:'status'},
  start_sales_report: { year: 2026 },
  generate_sales_report: { year: 2026 },
  get_report_status: { runId: '00000000-0000-4000-8000-000000000001' },
  approve_report: { runId: '00000000-0000-4000-8000-000000000001' },
  bulk_import_orders: { csv: 'customer_id,ordered_on,product_id,quantity\n701,2026-12-10,701,1' },
  get_import_status: { importId: '00000000-0000-4000-8000-000000000001' },
  search_sales_policy: { question: "discount" },
  find_products: { question: "storage" },
  add_policy_document: { document: "test-policy", title: "Test policy", content: "1. Test rule." },
  describe_schema: {},
  answer_business_question: { question: "best_customers" },
  compare_designs: { question: "best_customers" },
  get_my_plan: {},
  upgrade_plan: { plan: 'pro' },
  list_orders: {},
  get_order: { orderId: 701 },
  get_sales_summary: { groupBy: "customer" },
  create_order: baseOrder,
  add_to_draft: baseOrder,
  view_draft: {},
  clear_draft: {},
  submit_draft: {},
  open_order_form: {},
  list_my_companies: {},
  list_company_members: {},
  get_company_settings: {},
  update_company_settings: settingsA,
  update_company_playbook: { salesTargets: "Monthly revenue target", productTerms: "Standard terms", signOffSteps: "Admin review" },
  invite_member: { email: "someone@example.test" },
  remove_member: { email: "foreign@example.test" },
};

beforeEach(async () => {
  await setupAuthFor([a, b]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier = 'enterprise', database_binding = 'HYPERDRIVE_ENTERPRISE' WHERE org_id = ?").bind(b).run();
  await env.AUTH_DB.prepare('DELETE FROM member WHERE "userId" = ? AND "organizationId" = ?').bind("user-b", b).run();
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 1, ?, ?)')
    .bind("b-only", "Enterprise member", "foreign@example.test", Date.now(), Date.now()).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, ?, ?)')
    .bind("b-only", b, "b-only", "member", Date.now()).run();
  await Promise.all([a, b].map((orgId) => env.TENANT_KV.delete(tenantKey({ orgId }, "settings"))));
});

type Rpc = { error?: { message: string }; result?: { isError?: boolean; content?: { text: string }[]; structuredContent?: Record<string, unknown> } };
async function call(name: string, args: Record<string, unknown>, orgId = a, userId = "user-a") {
  const response = await request("tools/call", { name, arguments: args }, await token(userId, orgId));
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json<Rpc>();
}

function rejected(rpc: Rpc, message?: string) {
  expect(Boolean(rpc.error || rpc.result?.isError), JSON.stringify(rpc)).toBe(true);
  expect(rpc.result?.structuredContent).toBeUndefined();
  if (message) expect(rpc.error?.message ?? rpc.result?.content?.[0]?.text).toContain(message);
}

function output(rpc: Rpc) {
  expect(rpc.error, JSON.stringify(rpc)).toBeUndefined();
  expect(rpc.result?.isError, JSON.stringify(rpc)).not.toBe(true);
  expect(rpc.result?.structuredContent).toBeDefined();
  return rpc.result!.structuredContent!;
}

it.each([["org_id",b],["user_id","b-only"],["orgId",b],["userId","b-only"]])("rejects caller-supplied %s across the complete advertised tool list", async (key,value) => {
  const response = await request("tools/list", {}, await token("user-a", a));
  const listed = await response.json<{ result: { tools: { name: string; inputSchema: { properties: object } }[] } }>();
  expect(listed.result.tools.map(({ name }) => name).sort()).toEqual(Object.keys(tools).sort());
  for (const { name, inputSchema } of listed.result.tools) {
      expect(inputSchema.properties).not.toHaveProperty(key);
      rejected(await call(name, { ...tools[name as keyof typeof tools], [key]: value }));
  }
});

it("routes the same user's two tokens to two databases and refuses foreign order, customer and product IDs", async () => {
  for (const [orgId, own, foreign, label, value] of [
    [a, 701, 801, "Shared register", "11.00"],
    [b, 801, 701, "Dedicated register", "22.00"],
  ] as const) {
    const ownOrder = { orderId: own, customer: label };
    expect(output(await call("list_orders", { to: "2026-09-01" }, orgId)).orders).toEqual([expect.objectContaining(ownOrder)]);
    expect(output(await call("get_order", { orderId: own }, orgId))).toMatchObject(ownOrder);
    rejected(await call("get_order", { orderId: foreign }, orgId), "Order not found");
    rejected(await call("create_order", { ...baseOrder, customerId: foreign, items: [{ productId: own, quantity: 1 }] }, orgId), "Customer not found");
    rejected(await call("create_order", { ...baseOrder, customerId: own, items: [{ productId: foreign, quantity: 1 }] }, orgId), "Product not found");
    const filters = { to: "2026-09-01" };
    expect(output(await call("get_sales_summary", { groupBy: "customer", ...filters }, orgId)).rows).toEqual([{ label, value }]);
    expect(output(await call("answer_business_question", { question: "best_customers", ...filters }, orgId)).rows).toEqual([{ label, value }]);
    expect(output(await call("compare_designs", { question: "best_customers", ...filters }, orgId)))
      .toMatchObject({ flat: [{ label, value }], normalized: [{ label, value }] });
    expect(JSON.stringify(output(await call("describe_schema", {}, orgId)))).not.toMatch(/register|sentinel/);
  }
});

it("uses forced RLS on both databases even for the order query with no WHERE clause", async () => {
  for (const [orgId, database, orderId] of [[a, "neondb", 701], [b, "stockroom_enterprise", 801]] as const) {
    const ctx = await resolveTenant(env.AUTH_DB, "user-a", orgId);
    expect(ctx).not.toBeNull();
    const rows = await forTenant(ctx!, async (client) => (
      await client.query(`SELECT current_database() AS db, org_id, order_id FROM sales.orders ORDER BY order_id`)
    ).rows);
    expect(rows).toEqual([{ db: database, org_id: orgId, order_id: orderId }]);
  }
});

it("refuses guessed note URIs, foreign resource paths and prompt arguments", async () => {
  const bearer = await token("user-a", a);
  for (const [method, params] of [
    ["resources/list", {}], ["resources/templates/list", {}], ["prompts/list", {}],
    ["resources/read", { uri: `notes://${b}/1` }],
    ["resources/read", { uri: `stockroom://${b}/orders/801` }],
    ["prompts/get", { name: "sales_summary", arguments: { org_id: b, user_id: "b-only" } }],
  ] as const) {
    const response = await request(method, params, bearer);
    const data = await response.json<Record<string, unknown>>();
    const listing = data.result as { resources?: unknown[]; resourceTemplates?: unknown[]; prompts?: unknown[] } | undefined;
    if (method.endsWith("list") && listing) {
      if (method === 'resources/list') {
        expect(listing.resources).toHaveLength(6);
        expect(listing.resources).toContainEqual(expect.objectContaining({uri:'ui://stockroom/usage.html'}));
        expect(listing.resources).toContainEqual(expect.objectContaining({uri:'ui://stockroom/dashboard.html'}));
        expect(JSON.stringify(listing.resources)).not.toContain(b);
      } else if (method === "resources/templates/list") {
        // The Skills SDK adds exactly this template, with no tenant data.
        expect(listing.resourceTemplates).toEqual([
          { name: "io.modelcontextprotocol/skills", uriTemplate: "skill://{+path}" },
        ]);
        expect(JSON.stringify(listing.resourceTemplates)).not.toContain(b);
      } else expect(listing.prompts).toEqual([]);
    } else expect(data.error).toBeDefined();
  }
});

it("scopes company discovery to the user and refuses a company outside their memberships", async () => {
  const list = output(await call("list_my_companies", {}, a, "user-b"));
  expect(list.companies).toEqual([{ name: a, role: "member", current: true }]);
  expect(list.instructions).toMatch(/reconnect/i);
  expect((await request("tools/list", {}, await token("user-b", b))).status).toBe(403);
  expect(output(await call("list_company_members", {})).members).toEqual([
    { userId: "user-a", role: "admin" }, { userId: "user-b", role: "member" },
  ]);
  rejected(await call("remove_member", { email: "foreign@example.test" }), "Member not found");
  expect(output(await call("list_company_members", {}, b)).members).toContainEqual({ userId: "b-only", role: "member" });
});

it("keeps settings and KV reads scoped, and clears only the updating tenant's cached settings", async () => {
  expect(output(await call("update_company_settings", settingsB, b))).toEqual(settingsB);
  const foreignKey = tenantKey({ orgId: b }, "settings");
  expect(output(await call("get_company_settings", {}, b))).toEqual(settingsB);
  expect(await env.TENANT_KV.get(foreignKey, "json")).toEqual(settingsB);
  rejected(await call("get_company_settings", { key: foreignKey }));
  expect(output(await call("update_company_settings", settingsA, a))).toEqual(settingsA);
  expect(output(await call("get_company_settings", {}, a))).toEqual(settingsA);
  expect(await env.TENANT_KV.get(tenantKey({ orgId: a }, "settings"), "json")).toEqual(settingsA);
  expect(output(await call("update_company_settings", { ...settingsA, currency: "CAD" }, a)).currency).toBe("CAD");
  expect(await env.TENANT_KV.get(tenantKey({ orgId: a }, "settings"))).toBeNull();
  expect(await env.TENANT_KV.get(foreignKey, "json")).toEqual(settingsB);
  expect(output(await call("get_company_settings", {}, a)).currency).toBe("CAD");
});

it("uses a fresh role and membership on the next request, with a different company still available", async () => {
  const oldAdminToken = await token("user-a", a);
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE organizationId = ? AND userId = ?').bind("member", a, "user-a").run();
  for (const name of ["list_company_members", "update_company_settings", "update_company_playbook", "invite_member", "remove_member"] as const) {
    const response = await request("tools/call", { name, arguments: tools[name] }, oldAdminToken);
    rejected(await response.json<Rpc>(), "403 Forbidden");
  }
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE organizationId = ? AND userId = ?').bind("admin", a, "user-b").run();
  expect(output(await call("remove_member", { email: "user-a@example.test" }, a, "user-b"))).toEqual({ removed: true });
  for (const method of ["tools/list", "resources/list", "prompts/list"]) {
    expect((await request(method, {}, oldAdminToken)).status).toBe(403);
  }
  expect(output(await call("get_order", { orderId: 801 }, b)).orderId).toBe(801);
});

it("binds invitation acceptance to a signed-in verified matching email", async () => {
  const origin = "http://localhost:8787";
  const email = "invitee@example.test";
  const inviteUrl = new URL(String(output(await call("invite_member", { email })).inviteUrl));
  const invitationId = inviteUrl.searchParams.get("id");
  const invite = await env.AUTH_DB.prepare("SELECT organizationId, email FROM invitation WHERE id = ?").bind(invitationId).first();
  expect(invite).toMatchObject({ organizationId: a, email });
  const signIn = await exports.default.fetch(new Request(inviteUrl, { redirect: "manual" }));
  expect(signIn.status).toBe(303);
  expect(new URL(signIn.headers.get("Location")!).pathname).toBe("/sign-in");
  async function signUp(email: string) {
    const response = await exports.default.fetch(new Request(`${origin}/api/auth/sign-up/email`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ name: "Invite test", email, password: "test-password-2026" }),
    }));
    expect(response.status, await response.clone().text()).toBe(200);
    return response.headers.getSetCookie()[0].split(";")[0];
  }
  async function accept(cookie: string) {
    return exports.default.fetch(new Request(`${origin}/api/auth/organization/accept-invitation`, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
      body: JSON.stringify({ invitationId }),
    }));
  }
  const wrong = await signUp("wrong@example.test");
  const right = await signUp(email);
  const switchCompany = await exports.default.fetch(new Request(`${origin}/api/auth/organization/set-active`, {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: wrong, Origin: origin },
    body: JSON.stringify({ organizationId: b }),
  }));
  expect(switchCompany.ok).toBe(false);
  await env.AUTH_DB.prepare('UPDATE "user" SET emailVerified = 1 WHERE email = ?').bind("wrong@example.test").run();
  expect((await accept(wrong)).status).toBe(403);
  expect((await accept(right)).status).toBe(403);
  await env.AUTH_DB.prepare('UPDATE "user" SET emailVerified = 1 WHERE email = ?').bind(email).run();
  expect((await exports.default.fetch(new Request(inviteUrl, { headers: { Cookie: right } }))).status).toBe(200);
  const accepted = await accept(right);
  expect(accepted.status, await accepted.text()).toBe(200);
  expect((await accept(right)).status).toBe(400);
});
