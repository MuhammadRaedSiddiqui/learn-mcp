import type { Client } from "pg";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { widgetUris } from './widgets';
import { tenant } from "./tenant";
import { forTenant } from "./postgres";
import {
  anomaliesSql, customerExistsSql, insertOrderItemsSql, insertOrderSql, listOrdersSql,
  questionSql, questions, schemaSql,
} from "./sales-queries";

const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const question = z.enum(Object.keys(questions) as (keyof typeof questions)[])
  .describe(Object.entries(questions).map(([name, info]) => `${name}: ${info.metric}`).join(". "));

const questionInput = z.strictObject({
  question,
  from: z.iso.date().optional().describe("Inclusive start date, YYYY-MM-DD."),
  to: z.iso.date().optional().describe("Inclusive end date, YYYY-MM-DD."),
  limit: z.number().int().min(1).max(50).default(12).describe("Maximum result rows, default 12."),
}).refine(({ from, to }) => !from || !to || from <= to, { error: "from must be on or before to." });

const columns = z.array(z.string());
const schemaOutput = z.object({
  tables: z.array(z.object({
    name: z.string(),
    columns,
    primaryKey: columns,
    foreignKeys: z.array(z.object({ columns, table: z.string(), references: columns })),
  })),
});
const resultRows = z.array(z.object({
  label: z.string(),
  value: z.union([
    z.string().describe("Exact decimal or count as text."),
    z.null().describe("No qualifying orders to average."),
  ]),
}));
const answerOutput = z.object({ question, metric: z.string(), rows: resultRows });
const anomalyCounts = z.object({
  customersWithConflictingCities: z.number().int().nonnegative(),
  linesWithMultipleProducts: z.number().int().nonnegative(),
});
const comparisonOutput = z.object({
  question,
  metric: z.string(),
  flat: resultRows,
  normalized: resultRows,
  resultsDiffer: z.boolean(),
  anomalies: anomalyCounts.extend({
    update: z.string(),
    insert: z.string(),
    delete: z.string(),
  }),
});

const dateFilter = {
  from: z.iso.date().optional().describe("Inclusive start date, YYYY-MM-DD."),
  to: z.iso.date().optional().describe("Inclusive end date, YYYY-MM-DD."),
};
const validDates = ({ from, to }: { from?: string; to?: string }) => !from || !to || from <= to;
const datesError = { error: "from must be on or before to." };
const recordId = z.number().int().min(1).max(2_147_483_647);
const orderKey = z.strictObject({ orderedOn: z.iso.date(), orderId: recordId });
const listOutput = z.object({
  orders: z.array(orderKey.extend({ customerId: recordId, customer: z.string() })),
  nextCursor: z.union([
    z.string().describe("Cursor to request the next page."),
    z.null().describe("There are no more orders."),
  ]),
});
const listInput = z.strictObject({
  ...dateFilter,
  customerId: recordId.optional().describe("Filter by the customer ID."),
  productId: recordId.optional().describe("Only include orders containing this product ID."),
  limit: z.number().int().min(1).max(25).default(10).describe("Page size, 1–25."),
  cursor: z.string().min(1).max(200).optional().describe("Use the previous page’s nextCursor with the same filters."),
}).refine(validDates, datesError);

const summaryQuestions = {
  month: "monthly_revenue",
  product: "product_revenue",
  customer: "best_customers",
} as const;
const groupBy = z.enum(["month", "product", "customer"]);
const summaryInput = z.strictObject({
  ...dateFilter,
  groupBy: groupBy.default('month').describe("Group revenue by month (default), product, or customer. Use month for trends."),
  limit: z.number().int().min(1).max(25).default(12).describe("Maximum number of groups, 1–25."),
}).refine(validDates, datesError);
const summaryOutput = z.object({ groupBy, rows: resultRows });

const createInput = z.strictObject({
  customerId: recordId.describe("Existing customer ID."),
  orderedOn: z.iso.date().describe("Order date, YYYY-MM-DD."),
  items: z.array(z.strictObject({
    productId: recordId.describe("Existing product ID."),
    quantity: z.number().int().min(1).max(10_000).describe("Units of this product, 1–10,000."),
  })).min(1).max(25).describe("One to 25 lines, with each product listed once."),
}).refine(({ items }) => new Set(items.map(({ productId }) => productId)).size === items.length, {
  path: ["items"], error: "List each product once and combine its quantities.",
});
const createOutput = orderKey.extend({ lineCount: z.number().int().positive() });

class SalesInputError extends Error {}

function cursorKey(cursor: string | undefined) {
  if (!cursor) return undefined;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
    const decoded = Buffer.from(cursor, "base64url");
    if (decoded.toString("base64url") !== cursor) throw new Error();
    return orderKey.parse(JSON.parse(decoded.toString("utf8")));
  } catch {
    throw new SalesInputError("Invalid cursor. Start with the first page and use its nextCursor.");
  }
}

function toolError(message: string) {
  return { isError: true as const, structuredContent: { error: message }, content: [{ type: "text" as const, text: message }] };
}

function result<T extends Record<string, unknown>>(structuredContent: T, text: string) {
  return {
    structuredContent,
    content: [{ type: "text" as const, text: `${text}\n${JSON.stringify(structuredContent)}` }],
  };
}

export function registerSalesTools(server: McpServer) {
  async function run<T>(query: (client: Client, orgId: string) => Promise<T>, mode: "read" | "write" = "read") {
    try {
      return await forTenant(tenant(), query, mode);
    } catch (error) {
      if (error instanceof SalesInputError) return toolError(error.message);
      return toolError(mode === "write"
        ? "Unable to confirm the order. Check recent orders before trying again."
        : "Sales data is unavailable. Retry or ask the server operator to check its database connection.");
    }
  }

  server.registerTool("describe_schema", {
    description: "Use when asked how the sales database is organized or how its five tables join. Returns column names and primary and foreign keys. Includes no sample rows.",
    inputSchema: z.strictObject({}),
    outputSchema: schemaOutput,
    annotations,
  }, async () => run(async (client) => {
    const { rows } = await client.query(schemaSql);
    return result(schemaOutput.parse({ tables: rows }), "Sales schema and keys.");
  }));

  server.registerTool("answer_business_question", {
    description: "Answer a supported sales metric, ranking or order count for the signed-in company. Returns exact database figures as text; revenue uses recorded sale prices in sale currency. Date boundaries are inclusive. Returns at most 50 result rows; a limited ranking is not a complete total.",
    inputSchema: questionInput,
    outputSchema: answerOutput,
    annotations,
  }, async ({ question, from, to, limit }) => run(async (client, orgId) => {
    const { rows } = await client.query(questionSql(question, "normalized"), [orgId, from, to, limit]);
    const metric = questions[question].metric;
    return result(answerOutput.parse({ question, metric, rows }), metric + ".");
  }));

  server.registerTool("compare_designs", {
    description: "Use to explain why the old sales spreadsheet could disagree with the normalized database, including customers listed in two cities. Runs the same supported question on both designs for the signed-in company.",
    inputSchema: questionInput,
    outputSchema: comparisonOutput,
    annotations,
  }, async ({ question, from, to, limit }) => run(async (client, orgId) => {
    const params = [orgId, from, to, limit];
    const flat = resultRows.parse((await client.query(questionSql(question, "flat"), params)).rows);
    const normalized = resultRows.parse((await client.query(questionSql(question, "normalized"), params)).rows);
    const counts = (await client.query(anomaliesSql, params.slice(0, 3))).rows[0];
    return result(comparisonOutput.parse({
      question, metric: questions[question].metric, flat, normalized,
      resultsDiffer: JSON.stringify(flat) !== JSON.stringify(normalized),
      anomalies: {
        ...counts,
        update: "Customer and product details are copied across lines. Updating only some copies can split a city's totals.",
        insert: "Adding a customer or product to the flat table requires an order line.",
        delete: "Deleting the last line for a customer or product also removes its details from the flat table.",
      },
    }), "Flat sales and normalized sales.");
  }));

  registerAppTool(server, "list_orders", {
    description: "Show orders: opens the OrdersTable widget with recent orders for the signed-in company. Filter by inclusive dates, customer or product. Returns at most 25 orders per page; pass the returned nextCursor as cursor with the same filters. A page count is not the month's total order count.",
    _meta: { ui: { resourceUri: widgetUris.orders } },
    inputSchema: listInput,
    outputSchema: listOutput,
    annotations: { ...annotations, title: "List orders" },
  }, async ({ from, to, customerId, productId, limit, cursor }) => run(async (client, orgId) => {
    const after = cursorKey(cursor);
    const { rows } = await client.query(listOrdersSql, [
      orgId, from, to, customerId, productId, after?.orderedOn, after?.orderId, limit + 1,
    ]);
    const orders = rows.slice(0, limit);
    const last = orders.at(-1);
    const nextCursor = rows.length > limit && last
      ? Buffer.from(JSON.stringify({ orderedOn: last.orderedOn, orderId: last.orderId })).toString("base64url")
      : null;
    return result(listOutput.parse({ orders, nextCursor }), `Found ${orders.length} orders on this page.`);
  }));

  registerAppTool(server, "get_sales_summary", {
    description: "Show a sales trend or sales summary: opens the SalesChart widget with aggregated revenue totals in sale currency, using recorded prices. Default groups by month; optionally group by product or customer and filter dates. Returns at most 25 totals, no raw orders.",
    _meta: { ui: { resourceUri: widgetUris.sales } },
    inputSchema: summaryInput,
    outputSchema: summaryOutput,
    annotations: { ...annotations, title: "Get sales summary" },
  }, async ({ groupBy, from, to, limit }) => run(async (client, orgId) => {
    const { rows } = await client.query(questionSql(summaryQuestions[groupBy], "normalized"), [orgId, from, to, limit]);
    return result(summaryOutput.parse({ groupBy, rows }), `Revenue by ${groupBy}.`);
  }));

  const orderOutput = orderKey.extend({ customerId: recordId, customer: z.string() });
  server.registerTool("get_order", {
    description: "Find one order by ID in the signed-in company.",
    inputSchema: z.strictObject({ orderId: recordId }),
    outputSchema: orderOutput,
    annotations,
  }, async ({ orderId }) => run(async (client, orgId) => {
    const { rows: [order] } = await client.query(`
      SELECT o.order_id AS "orderId", to_char(o.ordered_on, 'YYYY-MM-DD') AS "orderedOn",
        o.customer_id AS "customerId", left(c.name, 120) AS customer
      FROM sales.orders o JOIN sales.customers c USING (org_id, customer_id)
      WHERE o.org_id = $1 AND o.order_id = $2
    `, [orgId, orderId]);
    if (!order) throw new SalesInputError("Order not found. Use an order ID from your current company.");
    return result(orderOutput.parse(order), `Found order ${orderId}.`);
  }));

  const catalogRow = z.object({ id: recordId, name: z.string() });
  const formOutput = z.object({ customers: z.array(catalogRow).max(25), products: z.array(catalogRow).max(25) });
  registerAppTool(server, 'open_order_form', {
    description: 'Add or create an order: opens the OrderForm widget so the user can enter a customer, date and product quantities. Call this when asked to add/create an order interactively. This tool only loads company catalog suggestions; submitting the form calls create_order through the host.',
    inputSchema: z.strictObject({}), outputSchema: formOutput, annotations,
    _meta: { ui: { resourceUri: widgetUris.form } },
  }, async () => run(async (client, orgId) => {
    const customers = (await client.query('SELECT customer_id AS id, left(name, 120) AS name FROM sales.customers WHERE org_id = $1 ORDER BY customer_id LIMIT 25', [orgId])).rows;
    const products = (await client.query('SELECT product_id AS id, left(name, 120) AS name FROM sales.products WHERE org_id = $1 ORDER BY product_id LIMIT 25', [orgId])).rows;
    return result(formOutput.parse({ customers, products }), 'Order form ready. Choose a company customer and products, an order date and quantities, then submit.');
  }));

  registerAppTool(server, "create_order", {
    description: "Submit an order for an existing customer and products in the signed-in company. Uses current catalog prices. Returns the new order ID. To show an interactive form first, call open_order_form. Do not retry an uncertain submission without checking recent orders.",
    _meta: { ui: { resourceUri: widgetUris.form, visibility: ['app', 'model'] } },
    inputSchema: createInput,
    outputSchema: createOutput,
    annotations: {
      title: "Create order", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false,
    },
  }, async ({ customerId, orderedOn, items }) => run(async (client, orgId) => {
    const customer = await client.query(customerExistsSql, [orgId, customerId]);
    if (!customer.rowCount) throw new SalesInputError("Customer not found. Use a customer ID from your company.");

    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 6))", [orgId]);
    const { rows: [{ orderId }] } = await client.query(insertOrderSql, [orgId, customerId, orderedOn]);
    const { rowCount } = await client.query(insertOrderItemsSql, [
      orgId, orderId, items.map(({ productId }) => productId), items.map(({ quantity }) => quantity),
    ]);
    if (rowCount !== items.length) throw new SalesInputError("Product not found. Check all product IDs and try again.");
    return result(createOutput.parse({ orderId, orderedOn, lineCount: rowCount }), `Created order ${orderId}.`);
  }, "write"));
}
