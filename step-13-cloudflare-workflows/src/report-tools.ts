import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { approveReport, reportStatus, startReport } from './reports';
import { ReportInputError, statusResult, yearSchema } from './report-schema';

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
