import { beforeAll, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { approvedRequest as request, setupAuthFor, token } from "./fixtures";

const { STEP17_TEST_TENANT: companyA } = env as typeof env & { STEP17_TEST_TENANT: string };
const companyB = companyA + "-b";

beforeAll(async () => {
  await setupAuthFor([companyA, companyB]);
  await env.AUTH_DB.prepare(
    'INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)',
  ).bind("foreign-only", "Foreign fixture", "foreign@example.test", Date.now(), Date.now()).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, ?, ?)')
    .bind("foreign-member", companyB, "foreign-only", "member", Date.now()).run();
});

type Row = { label: string; value: string | null };
type Table = { name: string; columns: string[]; primaryKey: string[]; foreignKeys: { columns: string[]; table: string; references: string[] }[] };
type Output = {
  orders?: { orderId: number; customer: string }[];
  nextCursor?: string | null;
  members?: { userId: string }[];
  orderId?: number;
  rows?: Row[]; flat?: Row[]; normalized?: Row[]; tables?: Table[]; resultsDiffer?: boolean;
  anomalies?: { customersWithConflictingCities: number; linesWithMultipleProducts: number };
};
type Rpc = { error?: object; result?: { isError?: boolean; structuredContent?: Output; content?: unknown } };

async function invoke(name: string, args: Record<string, unknown>, orgId = companyA): Promise<Rpc> {
  const response = await request("tools/call", { name, arguments: args }, await token("user-a", orgId));
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json<Rpc>();
}

async function output(name: string, args: Record<string, unknown>, orgId?: string): Promise<Output> {
  const rpc = await invoke(name, args, orgId);
  expect(rpc.error).toBeUndefined();
  expect(rpc.result).toBeDefined();
  expect(rpc.result?.isError, JSON.stringify(rpc)).not.toBe(true);
  return rpc.result!.structuredContent!;
}

const expected: Record<string, Row[]> = {
  monthly_revenue: [{ label: "2025-01", value: "45.00" }, { label: "2025-02", value: "45.00" }],
  top_products: [{ label: "Gadget", value: "4" }, { label: "Widget", value: "3" }],
  best_customers: [{ label: "Amina", value: "80.00" }, { label: "Bilal", value: "10.00" }],
  revenue_by_category: [{ label: "Storage", value: "60.00" }, { label: "Office", value: "30.00" }],
  revenue_by_city: [{ label: "Karachi", value: "80.00" }, { label: "Islamabad", value: "10.00" }],
  sales_summary: [{ label: "total", value: "90.00" }],
  busiest_days: [
    { label: "2025-01-01", value: "1" },
    { label: "2025-01-02", value: "1" },
    { label: "2025-02-01", value: "1" },
  ],
  monthly_order_count: [{ label: "2025-01", value: "2" }, { label: "2025-02", value: "1" }],
  average_order_value: [{ label: "average", value: "30.00" }],
  repeat_customers: [{ label: "Amina", value: "2" }],
};

it.each(Object.entries(expected))("answers %s over the signed-in company's known sample", async (question, rows) => {
  expect((await output("answer_business_question", { question })).rows).toEqual(rows);
});

it("honors inclusive dates and limits", async () => {
  expect((await output("answer_business_question", {
    question: "top_products", from: "2025-01-01", to: "2025-01-02", limit: 1,
  })).rows).toEqual([{ label: "Widget", value: "3" }]);
});

it("shows only shared table metadata and includes org_id in every key", async () => {
  const a = await output("describe_schema", {});
  expect(a).toEqual(await output("describe_schema", {}, companyB));
  expect(Object.keys(a)).toEqual(["tables"]);
  expect(a.tables!.map((table) => table.name)).toEqual(["categories", "customers", "order_items", "orders", "products"]);
  for (const table of a.tables!) {
    expect(table.columns).toContain("org_id");
    expect(table.primaryKey[0]).toBe("org_id");
    for (const key of table.foreignKeys) {
      expect(key.columns[0]).toBe("org_id");
      expect(key.references[0]).toBe("org_id");
    }
  }
  expect(a.tables!.flatMap((table) => table.foreignKeys)).toHaveLength(4);
  expect(JSON.stringify(a)).not.toMatch(/Amina|Company B/);
});

it("compares the two designs for each company and explains the conflicting city", async () => {
  const args = { question: "revenue_by_city" };
  const a = await output("compare_designs", args);
  expect(a.resultsDiffer).toBe(true);
  expect(a.normalized).toEqual(expected.revenue_by_city);
  expect(a.flat).toEqual([
    { label: "Karachi", value: "45.00" }, { label: "Lahore", value: "35.00" }, { label: "Islamabad", value: "10.00" },
  ]);
  expect(a.anomalies?.customersWithConflictingCities).toBe(1);
  const b = await output("compare_designs", args, companyB);
  expect(b.flat).toEqual([{ label: "Company B city", value: "900.00" }]);
  expect(b.normalized).toEqual(b.flat);
  expect(b.resultsDiffer).toBe(false);
  expect(b.anomalies?.customersWithConflictingCities).toBe(0);
  expect((await output("answer_business_question", args, companyB)).rows).toEqual(b.normalized);
});

it.each([
  ["describe_schema", { sql: "SELECT 1" }],
  ["answer_business_question", { question: "monthly_revenue", sql: "SELECT 1" }],
  ["compare_designs", { question: "monthly_revenue", sql: "SELECT 1" }],
  ["answer_business_question", { question: "SELECT 1" }],
  ["answer_business_question", { question: "monthly_revenue", org_id: companyB }],
  ["compare_designs", { question: "monthly_revenue", from: "2025-02-01", to: "2025-01-01" }],
] as const)("rejects unsupported inputs to %s", async (name, args) => {
  const rpc = await invoke(name, args);
  expect(Boolean(rpc.error || rpc.result?.isError)).toBe(true);
  expect(rpc.result?.structuredContent).toBeUndefined();
});

it("data matrix isolates the list tool", async () => {
  const a = await output("list_orders", { from: "2025-01-01", to: "2025-02-01", limit: 2 });
  expect(a.orders?.length, "The list tool must show the signed-in company's own orders").toBe(2);
  expect(a.orders?.map((order) => order.orderId)).toEqual([3, 2]);
  expect(a.nextCursor).toBeTruthy();
  const next = await output("list_orders", {
    from: "2025-01-01", to: "2025-02-01", limit: 2, cursor: a.nextCursor,
  });
  expect(next.orders?.map((order) => order.orderId)).toEqual([1]);
  expect(next.nextCursor).toBeNull();
  const b = await output("list_orders", { from: "2025-01-01", to: "2025-02-01" }, companyB);
  expect(b.orders?.map((order) => order.customer)).toEqual(["Company B customer"]);
  const filtered = await output("list_orders", { customerId: 1, productId: 2, to: "2025-01-31" });
  expect(filtered.orders?.map((order) => order.orderId)).toEqual([1]);
  expect((await invoke("list_orders", { cursor: "invalid" })).result?.isError).toBe(true);
});

it("data matrix isolates each sales summary grouping", async () => {
  expect((await output("get_sales_summary", { groupBy: "month" })).rows).toEqual(expected.monthly_revenue);
  expect((await output("get_sales_summary", { groupBy: "customer" })).rows).toEqual(expected.best_customers);
  expect((await output("get_sales_summary", { groupBy: "product" })).rows).toEqual([
    { label: "Gadget", value: "60.00" }, { label: "Widget", value: "30.00" },
  ]);
  expect((await output("get_sales_summary", { groupBy: "product" }, companyB)).rows).toEqual([
    { label: "Company B product", value: "900.00" },
  ]);
});

it("data matrix isolates the company members tool", async () => {
  const a = await output("list_company_members", {});
  const b = await output("list_company_members", {}, companyB);
  expect(a.members?.map(({ userId }) => userId)).toEqual(["user-a", "user-b"]);
  expect(b.members?.map(({ userId }) => userId)).toEqual(["foreign-only", "user-a", "user-b"]);
});

it("data matrix isolates order writes, rolls back invalid lines, and saves the current price", async () => {
  const base = { customerId: 1, orderedOn: "2024-01-01", items: [{ productId: 1, quantity: 2 }] };
  for (const field of ["customerId", "productId"] as const) {
    async function tryId(id: number) {
      const args = field === "customerId" ? { ...base, customerId: id } : {
        ...base, items: [...base.items, { productId: id, quantity: 1 }],
      };
      const rpc = await invoke("create_order", args);
      expect(rpc.result?.isError).toBe(true);
      expect(rpc.result?.content).toEqual([{
        type: "text",
        text: field === "customerId"
          ? "Customer not found. Use a customer ID from your company."
          : "Product not found. Check all product IDs and try again.",
      }]);
      return rpc.result?.content;
    }
    expect(await tryId(77)).toEqual(await tryId(999));
  }
  for (const args of [
    { ...base, org_id: companyB },
    { ...base, orderedOn: "2024-02-31" },
    { ...base, items: [{ productId: 1, quantity: 0 }] },
    { ...base, items: [{ productId: 1, quantity: 1, unitPrice: 1 }] },
    { ...base, items: [...base.items, ...base.items] },
  ]) {
    const rpc = await invoke("create_order", args);
    expect(Boolean(rpc.error || rpc.result?.isError)).toBe(true);
  }
  expect((await output("list_orders", { to: "2024-12-31" })).orders).toEqual([]);
  const first = await output("create_order", base);
  expect(first).toEqual({ orderId: 4, orderedOn: "2024-01-01", lineCount: 1 });
  const parallel = await Promise.all([output("create_order", base), output("create_order", base)]);
  expect(parallel.map(({ orderId }) => orderId).sort()).toEqual([5, 6]);
  expect((await output("list_orders", { to: "2024-12-31" }, companyB)).orders).toEqual([]);
  const revenue = await output("get_sales_summary", { groupBy: "month", to: "2024-12-31" });
  expect(revenue.rows).toEqual([{ label: "2024-01", value: "72.00" }]);
});
