import type { Client } from "pg";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { identity } from "./identity";
import { readOnly } from "./postgres";
import { anomaliesSql, questionSql, questions, schemaSql } from "./sales-queries";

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

function result<T extends Record<string, unknown>>(structuredContent: T, text: string) {
  return {
    structuredContent,
    content: [{ type: "text" as const, text: `${text}\n${JSON.stringify(structuredContent)}` }],
  };
}

export function registerSalesTools(server: McpServer, connectionString: string) {
  async function read<T>(run: (client: Client, orgId: string) => Promise<T>) {
    const { orgId } = identity();
    try {
      return await readOnly(connectionString, (client) => run(client, orgId));
    } catch {
      const message = "Sales data is unavailable. Retry or ask the server operator to check its database connection.";
      return { isError: true, content: [{ type: "text" as const, text: message }] };
    }
  }

  server.registerTool("describe_schema", {
    description: "Use when asked how the sales database is organized or how its five tables join. Returns column names and primary and foreign keys. Includes no sample rows.",
    inputSchema: z.strictObject({}),
    outputSchema: schemaOutput,
    annotations,
  }, async () => read(async (client) => {
    const { rows } = await client.query(schemaSql);
    return result(schemaOutput.parse({ tables: rows }), "Sales schema and keys.");
  }));

  server.registerTool("answer_business_question", {
    description: "Use for sales totals, rankings, order counts, or trends for the signed-in company. Choose one supported question and optionally specify a date range and result limit.",
    inputSchema: questionInput,
    outputSchema: answerOutput,
    annotations,
  }, async ({ question, from, to, limit }) => read(async (client, orgId) => {
    const { rows } = await client.query(questionSql(question, "normalized"), [orgId, from, to, limit]);
    const metric = questions[question].metric;
    return result(answerOutput.parse({ question, metric, rows }), metric + ".");
  }));

  server.registerTool("compare_designs", {
    description: "Use to explain why the old sales spreadsheet could disagree with the normalized database, including customers listed in two cities. Runs the same supported question on both designs for the signed-in company.",
    inputSchema: questionInput,
    outputSchema: comparisonOutput,
    annotations,
  }, async ({ question, from, to, limit }) => read(async (client, orgId) => {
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
}
