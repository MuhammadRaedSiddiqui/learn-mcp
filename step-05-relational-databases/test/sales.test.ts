import { beforeAll, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { request, setupAuth, token } from "./fixtures";

async function inPostgres<T>(run: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
  client.on("error", () => console.error("The test database connection was interrupted."));
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  await setupAuth();
  await inPostgres(async (client) => {
    await client.query(`
      INSERT INTO sales.customers VALUES
        ('company-1', 1, 'Amina', 'amina@example.test', 'Karachi'),
        ('company-1', 2, 'Bilal', 'bilal@example.test', 'Islamabad'),
        ('company-2', 1, 'Company B customer', 'other@example.test', 'Company B city');
      INSERT INTO sales.categories VALUES
        ('company-1', 1, 'Office'), ('company-1', 2, 'Storage'), ('company-2', 1, 'Company B category');
      INSERT INTO sales.products VALUES
        ('company-1', 1, 'Widget', 1, 12), ('company-1', 2, 'Gadget', 2, 20),
        ('company-2', 1, 'Company B product', 1, 900);
      INSERT INTO sales.orders VALUES
        ('company-1', 1, 1, '2025-01-01'), ('company-1', 2, 2, '2025-01-02'),
        ('company-1', 3, 1, '2025-02-01'), ('company-2', 1, 1, '2025-01-01');
      INSERT INTO sales.order_items VALUES
        ('company-1', 1, 1, 1, 2, 10), ('company-1', 1, 2, 2, 1, 15),
        ('company-1', 2, 1, 1, 1, 10), ('company-1', 3, 1, 2, 3, 15),
        ('company-2', 1, 1, 1, 1, 900);
      INSERT INTO staging.flat_sales VALUES
        ('company-1', 1, 1, '2025-01-01', 1, 'Amina', 'amina@example.test', 'Lahore', '1', 'Widget', '1', 'Office', '12', '10', 2),
        ('company-1', 1, 2, '2025-01-01', 1, 'Amina', 'amina@example.test', 'Lahore', '2', 'Gadget', '2', 'Storage', '20', '15', 1),
        ('company-1', 2, 1, '2025-01-02', 2, 'Bilal', 'bilal@example.test', 'Islamabad', '1', 'Widget', '1', 'Office', '12', '10', 1),
        ('company-1', 3, 1, '2025-02-01', 1, 'Amina', 'amina@example.test', 'Karachi', '2', 'Gadget', '2', 'Storage', '20', '15', 3),
        ('company-2', 1, 1, '2025-01-01', 1, 'Company B customer', 'other@example.test', 'Company B city',
         '1', 'Company B product', '1', 'Company B category', '900', '900', 1);
    `);
  });
}, 30000);

type Row = { label: string; value: string | null };
type Table = { name: string; columns: string[]; primaryKey: string[]; foreignKeys: { columns: string[]; table: string; references: string[] }[] };
type Output = {
  rows?: Row[]; flat?: Row[]; normalized?: Row[]; tables?: Table[]; resultsDiffer?: boolean;
  anomalies?: { customersWithConflictingCities: number; linesWithMultipleProducts: number };
};
type Rpc = { error?: object; result?: { isError?: boolean; structuredContent?: Output } };

async function invoke(name: string, args: Record<string, unknown>, orgId = "company-1"): Promise<Rpc> {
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

it("records all four migrations and preserves every demo product and sale amount", async () => {
  await inPostgres(async (client) => {
    const { rows } = await client.query("SELECT filename FROM public.schema_migrations ORDER BY filename");
    expect(rows.map(({ filename }) => filename)).toEqual([
      "001_flat_sales.sql", "002_first_normal_form.sql", "003_second_normal_form.sql", "004_third_normal_form.sql",
    ]);
    const demo = await client.query(`
      SELECT
        (SELECT count(*)::int FROM staging.flat_sales WHERE org_id = 'demo') AS flat,
        (SELECT count(*)::int FROM sales.order_items WHERE org_id = 'demo') AS items,
        (SELECT count(*)::int FROM sales.orders WHERE org_id = 'demo') AS orders,
        (SELECT sum(quantity * unit_price) FROM sales.order_items WHERE org_id = 'demo') =
        (SELECT sum(f.quantity * v.price::numeric) FROM staging.flat_sales f
         CROSS JOIN LATERAL unnest(string_to_array(f.unit_prices, '|')) AS v(price)
         WHERE f.org_id = 'demo') AS "totalsMatch"
    `);
    expect(demo.rows[0]).toEqual({ flat: 400, items: 403, orders: 200, totalsMatch: true });
  });
});

it("enforces not-null, check, unique, primary and tenant foreign keys", async () => {
  await inPostgres(async (client) => {
    const invalid = [
      ["INSERT INTO sales.customers VALUES ('company-1', 98, NULL, 'new@example.test', 'Lahore')", "23502"],
      ["INSERT INTO sales.order_items VALUES ('company-1', 1, 99, 1, 0, 10)", "23514"],
      ["INSERT INTO sales.customers VALUES ('company-1', 98, 'New', 'amina@example.test', 'Lahore')", "23505"],
      ["INSERT INTO sales.orders VALUES ('company-1', 1, 1, '2025-03-01')", "23505"],
      ["INSERT INTO sales.orders VALUES ('company-2', 99, 2, '2025-03-01')", "23503"],
      ["INSERT INTO sales.order_items VALUES ('company-2', 1, 99, 2, 1, 10)", "23503"],
    ];
    for (const [sql, code] of invalid) await expect(client.query(sql)).rejects.toMatchObject({ code });
  });
});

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
  expect(a).toEqual(await output("describe_schema", {}, "company-2"));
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
  const b = await output("compare_designs", args, "company-2");
  expect(b.flat).toEqual([{ label: "Company B city", value: "900.00" }]);
  expect(b.normalized).toEqual(b.flat);
  expect(b.resultsDiffer).toBe(false);
  expect(b.anomalies?.customersWithConflictingCities).toBe(0);
  expect((await output("answer_business_question", args, "company-2")).rows).toEqual(b.normalized);
});

it.each([
  ["describe_schema", { sql: "SELECT 1" }],
  ["answer_business_question", { question: "monthly_revenue", sql: "SELECT 1" }],
  ["compare_designs", { question: "monthly_revenue", sql: "SELECT 1" }],
  ["answer_business_question", { question: "SELECT 1" }],
  ["answer_business_question", { question: "monthly_revenue", org_id: "company-2" }],
  ["compare_designs", { question: "monthly_revenue", from: "2025-02-01", to: "2025-01-01" }],
] as const)("rejects unsupported inputs to %s", async (name, args) => {
  const rpc = await invoke(name, args);
  expect(Boolean(rpc.error || rpc.result?.isError)).toBe(true);
  expect(rpc.result?.structuredContent).toBeUndefined();
});
