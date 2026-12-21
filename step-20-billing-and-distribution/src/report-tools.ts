import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { approveReport, reportStatus, startReport, startTaskReport } from './reports';
import { ReportInputError, reportInput, reportOutput, statusResult, yearSchema } from './report-schema';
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
export function registerReportTools(server: McpServer) {
  // Tasks-capable requests are handled by the authenticated adapter in tasks.ts.
  registerAppTool(server, 'generate_sales_report', {
    description: "Tasks-managed sales report with progress, input and cancellation. Returns a task handle immediately (task ID = run ID). Track with tasks/get until completed, answer size confirmation with tasks/update, or stop with tasks/cancel. For clients without Tasks support use start_sales_report and get_report_status instead.",
    _meta: { ui: { resourceUri: widgetUris.task } },
    inputSchema: reportInput,
    outputSchema: reportOutput,
    // One new durable job per call; only our company database/service is involved.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ year, months }) => run(reportOutput, async () => {
    if (months > 12) throw new ReportInputError('Reports over 12 months require Tasks support for confirmation. Use start_sales_report for a standard year.');
    const { runId, warning } = await startTaskReport(year, months);
    return {
      taskId: runId, status: 'working' as const, pollIntervalMs: 2000,
      statusMessage: 'Report starting. Use get_report_status with this task ID as runId; a company admin must approve_report when waiting.',
      ...(warning ? { warning } : {}),
    };
  }));
  registerAppTool(server,'start_sales_report', {
    _meta:{ui:{resourceUri:widgetUris.task}},
    description: "Hand off a standard 12-month sales report and check back later using get_report_status. Returns a run ID immediately. Each call starts a NEW report. When waiting, ask a company admin to approve_report; done means published.",
    inputSchema: z.strictObject({ year: yearSchema }), outputSchema: startResult,
    // Creates one new durable job per call; only our company database/service is involved.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ year }) => run(startResult, () => startReport(year)));
  registerAppTool(server,'get_report_status', {
    _meta:{ui:{resourceUri:widgetUris.task}},
    description: 'Read a report run in the signed-in company. Returns only status/current step, a short published summary, or a plain failure reason and next action. waiting means an admin must approve_report; done means published. No raw orders or Workflow state.',
    inputSchema: z.strictObject({ runId: z.uuid() }), outputSchema: statusResult.extend({runId:z.uuid()}),
    // Repeated status reads do not modify the report or any external system.
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ runId }) => run(statusResult.extend({runId:z.uuid()}), async () => ({...await reportStatus(runId),runId})));
  server.registerTool('approve_report', {
    description: 'Current company admins only: approve a waiting company-owned report for publication. Permission is checked again by the job before publishing. If delivery is uncertain, check status before retrying as the same admin.',
    inputSchema: z.strictObject({ runId: z.uuid() }), outputSchema: approvalResult,
    // Sends an event, so repeated delivery is possible; publication itself is idempotent.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ runId }) => run(approvalResult, () => approveReport(runId)));
}
