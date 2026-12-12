import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { approveReport, reportStatus, startReport, startTaskReport } from './reports';
import { ReportInputError, monthsSchema, statusResult, yearSchema } from './report-schema';
import { widgetUris } from './widgets';

async function run<T extends Record<string, unknown>>(schema: z.ZodType<T>, action: () => Promise<T>) {
  try {
    const data = schema.parse(await action());
    return { structuredContent: data, content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof ReportInputError ? error.message :
      'Report service unavailable. Check an existing run before starting another; ask your administrator if it stays pending.' }] };
  }
}
const startResult = z.strictObject({ runId: z.uuid(), warning: z.string().max(240).optional() });
const approvalResult = z.strictObject({ runId: z.uuid(), approvalSent: z.literal(true) });
// The task handle generate_sales_report returns at once. The run ID doubles
// as the MCP task ID: clients track it with tasks/get, answer size
// confirmations with tasks/update and stop it with tasks/cancel.
const taskHandleResult = z.strictObject({
  taskId: z.uuid(), status: z.literal('working'),
  pollIntervalMs: z.number().int().positive(), statusMessage: z.string().max(500),
  warning: z.string().max(240).optional(),
});
export function registerReportTools(server: McpServer) {
  // NOTE: the installed SDK's public registerTool hard-codes `execution` to
  // undefined, so taskSupport:'required' cannot be advertised through any
  // public API. The tool still behaves task-based (handle now, poll tasks/get
  // later), which works for clients with and without Tasks support alike.
  registerAppTool(server, 'generate_sales_report', {
    description: 'Start a sales report as a standard MCP task and return its task handle at once (task ID = run ID). Track it with tasks/get until completed, answer the size confirmation with tasks/update when it asks for input, or stop it with tasks/cancel. For clients without Tasks support use start_sales_report and get_report_status instead.',
    _meta: { ui: { resourceUri: widgetUris.task } },
    inputSchema: z.strictObject({ year: yearSchema, months: monthsSchema.default(12) }),
    outputSchema: taskHandleResult,
    // One new durable job per call; only our company database/service is involved.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ year, months }) => run(taskHandleResult, async () => {
    const { runId, warning } = await startTaskReport(year, months);
    return {
      taskId: runId, status: 'working' as const, pollIntervalMs: 2000,
      statusMessage: months > 12
        ? 'Report starting. It covers more than 12 months, so a size confirmation will be requested before any data is read.'
        : 'Report starting. Check tasks/get for progress.',
      ...(warning ? { warning } : {}),
    };
  }));
  server.registerTool('start_sales_report', {
    description: 'Start a year of sales reporting for the signed-in company and return a run ID immediately. Each call starts a NEW report. Check get_report_status until waiting, then ask a company admin to approve_report; done means published.',
    inputSchema: z.strictObject({ year: yearSchema }), outputSchema: startResult,
    // Creates one new durable job per call; only our company database/service is involved.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ year }) => run(startResult, () => startReport(year)));
  server.registerTool('get_report_status', {
    description: 'Read a report run in the signed-in company. Returns only status/current step, a short published summary, or a plain failure reason and next action. waiting means an admin must approve_report; done means published. No raw orders or Workflow state.',
    inputSchema: z.strictObject({ runId: z.uuid() }), outputSchema: statusResult,
    // Repeated status reads do not modify the report or any external system.
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ runId }) => run(statusResult, () => reportStatus(runId)));
  server.registerTool('approve_report', {
    description: 'Current company admins only: approve a waiting company-owned report for publication. Permission is checked again by the job before publishing. If delivery is uncertain, check status before retrying as the same admin.',
    inputSchema: z.strictObject({ runId: z.uuid() }), outputSchema: approvalResult,
    // Sends an event, so repeated delivery is possible; publication itself is idempotent.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ runId }) => run(approvalResult, () => approveReport(runId)));
}
