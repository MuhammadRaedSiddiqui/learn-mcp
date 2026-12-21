import { observeOperation } from './observability';
import { z } from 'zod';
import { env } from 'cloudflare:workers';
import { forTenant } from './postgres';
import { resolveTenant, tenant } from './tenant';
import { SIZE_CONFIRM_EVENT, SIZE_CONFIRM_KEY, ReportInputError, reportInput, reportToolResult } from './report-schema';
import { startTaskReport } from './reports';
import { billingGuard } from './billing-guard';
import { confirmationFields, confirmationGate } from './confirmation';
import { requireAuthority } from './authority';
import type { ServerContext } from '@modelcontextprotocol/server';
import { writeLimit } from './user-state';

// Step 20: the MCP Tasks extension over the step 13 report Workflow.
//
// The installed SDK (2.4.0) exports Task *types* but no task store, task
// executor, or tasks/* handlers: its public registerTool even hard-codes
// `execution` to undefined, and the spec-method overload refuses tasks/*.
// So tasks/get, tasks/update and tasks/cancel are implemented here per the
// 2026-07-28 Tasks extension schema (field names below mirror that schema),
// backed only by the Workflow instance status and the Neon run row.
// Task ID = Workflow instance ID = report run ID. Nothing lives in Worker
// memory, so any copy of this stateless Worker answers identically.

export const TASK_METHODS = ['tasks/get', 'tasks/update', 'tasks/cancel'] as const;
export const TASK_EXTENSION = 'io.modelcontextprotocol/tasks';
export const TASK_NOT_FOUND = { code: -32602, message: 'Task not found.' } as const;
const POLL_INTERVAL_MS = 2000;

export class TaskNotFound extends Error {}
class TaskCancellationError extends Error {}

async function terminateTask(runId: string): Promise<void> {
  try { await observeOperation('workflow.terminate',tenant(),async()=>(await observeOperation('workflow.get',tenant(),()=>env.SALES_REPORT.get(runId))).terminate()); }
  catch {
    throw new TaskCancellationError('Cancellation could not be confirmed. Check the task and retry the request.');
  }
}

// Every tasks/get and cancel checks the caller's company first: the Neon
// lookup is tenant-scoped, and a foreign task throws exactly like an unknown
// ID before the Workflow binding is ever touched.
type TaskRow = {
  user_id: string; year: number; months: number; status: string; current_step: string;
  reason: string | null; created_at: Date | string; updated_at: Date | string;
  summary: unknown;
};
const terminalRow = ['done', 'expired', 'refused', 'failed', 'cancelled'];

async function readTaskRow(runId: string): Promise<TaskRow> {
  const ctx = tenant();
  const row = await forTenant(ctx, async (db, org) => {
    const { rows: [found] } = await db.query<TaskRow>(`SELECT r.user_id,r.year,r.months,r.status,r.current_step,r.reason,
      r.created_at,r.updated_at,CASE WHEN r.status='done' THEN p.summary ELSE NULL END AS summary
      FROM sales.report_runs r LEFT JOIN sales.reports p USING(org_id,run_id)
      WHERE r.org_id=$1 AND r.run_id=$2`, [org, runId]);
    return found ?? null;
  });
  if (!row) throw new TaskNotFound('Task not found.');
  return row;
}

async function workflowStatus(runId: string): Promise<string> {
  try {
    const runtime = await observeOperation('workflow.status',tenant(),async()=>(await observeOperation('workflow.get',tenant(),()=>env.SALES_REPORT.get(runId))).status());
    const status = (runtime as { status?: unknown }).status;
    return typeof status === 'string' ? status : 'unknown';
  } catch {
    // A transient lookup never replaces durable progress; the client polls again.
    return 'unknown';
  }
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function spanLabel(year: number, months: number): string {
  const fmt = (d: Date) => d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const start = new Date(Date.UTC(year, 0, 1));
  if (months <= 1) return fmt(start);
  return `${fmt(start)} through ${fmt(new Date(Date.UTC(year, months - 1, 1)))}`;
}

export function sizeConfirmMessage(year: number, months: number): string {
  return `This report covers ${months} months of orders (${spanLabel(year, months)}), more than the standard 12-month report. Confirm to run it, or decline to cancel.`;
}

function sizeConfirmInput(year: number, months: number) {
  return {
    [SIZE_CONFIRM_KEY]: {
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: sizeConfirmMessage(year, months),
        requestedSchema: {
          type: 'object',
          properties: {
            confirm: {
              type: 'boolean', title: 'Run this report',
              description: `Set to true to run the ${months}-month report, false to cancel it.`,
            },
          },
          required: ['confirm'],
        },
      },
    },
  };
}

async function pagesRead(runId: string): Promise<number | null> {
  try {
    return await forTenant(tenant(), async (db, org) => {
      const { rows: [row] } = await db.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM sales.report_pages WHERE org_id=$1 AND run_id=$2', [org, runId]);
      return Number(row?.n ?? 0);
    });
  } catch { return null; }
}

// When the starter lost membership mid-task, the task must not hang or run
// for them: terminate the Workflow successfully before recording a terminal
// cancelled run with a clear reason. Called from tasks/get and tasks/update,
// never from background work (which re-checks authority at each step itself).
async function cancelIfStarterGone(runId: string, row: TaskRow): Promise<boolean> {
  if (terminalRow.includes(row.status)) return false;
  const ctx = tenant();
  const starter = await resolveTenant(env.AUTH_DB, row.user_id, ctx.orgId);
  if (starter) return false;
  await terminateTask(runId);
  await forTenant(ctx, async (db, org) => {
    await db.query(`UPDATE sales.report_runs SET status='cancelled',current_step=$3,
      reason='The starter is no longer a member of this company, so the task was cancelled.',
      finished_at=coalesce(finished_at,now()),updated_at=now()
      WHERE org_id=$1 AND run_id=$2 AND status NOT IN ('done','expired','refused','failed','cancelled')`,
      [org, runId, row.current_step]);
  }, 'write');
  return true;
}

// The MCP envelope adds `_meta` alongside method params, so these are
// non-strict: unknown keys are stripped, never rejected.
const getTaskParams = z.object({ taskId: z.uuid() });
const confirmationContent = z.strictObject({ confirm: z.boolean() });
const taskInputResponse = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('accept'), content: confirmationContent }),
  z.strictObject({ action: z.enum(['decline', 'cancel']), content: confirmationContent.optional() }),
]);
const updateTaskParams = z.object({
  taskId: z.uuid(),
  inputResponses: z.record(z.string(), z.json()),
});

type TaskView = {
  taskId: string; status: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';
  statusMessage?: string; createdAt: string; lastUpdatedAt: string; ttlMs: number | null;
  pollIntervalMs?: number; inputRequests?: Record<string, unknown>;
  result?: Record<string, unknown>; error?: { code: number; message: string };
};

async function taskView(runId: string): Promise<TaskView> {
  let row = await readTaskRow(runId);
  const base = {
    taskId: runId, createdAt: iso(row.created_at), lastUpdatedAt: iso(row.updated_at), ttlMs: null as number | null,
  };
  if (!terminalRow.includes(row.status) && await cancelIfStarterGone(runId, row)) {
    row = await readTaskRow(runId);
    return { ...base, lastUpdatedAt: iso(row.updated_at), status: 'cancelled',
      statusMessage: row.reason ?? 'The task was cancelled.' };
  }
  const wf = row.status === 'cancelled' ? 'terminated' : await workflowStatus(runId);
  // Completion may have committed after the first row snapshot. Refresh once
  // before comparing it with the Workflow's newer status.
  if (wf === 'complete' && !terminalRow.includes(row.status)) {
    row = await readTaskRow(runId);
    base.createdAt = iso(row.created_at);
    base.lastUpdatedAt = iso(row.updated_at);
  }
  // A cancelled row stays cancelled no matter what the Workflow did after.
  if (row.status === 'cancelled') {
    return { ...base, status: 'cancelled', statusMessage: row.reason ?? 'The task was cancelled.' };
  }
  if (row.status === 'done' || wf === 'complete' || ['failed', 'refused', 'expired'].includes(row.status)) {
    if (row.status === 'done') {
      const summary = row.summary as Record<string, unknown>;
      const text = `Sales report for ${row.year} (${row.months} months) is ready: ` +
        `${String(summary.orders ?? '?')} orders, revenue ${String(summary.revenue ?? '?')}.`;
      return { ...base, status: 'completed',
        statusMessage: `Report for ${row.year} (${row.months} months) completed.`,
        result: reportToolResult.parse({ content: [{ type: 'text', text }],
          structuredContent: { taskId: runId, status: 'completed', year: row.year, months: row.months, summary } }) };
    }
    // Terminal bookkeeping (failed, refused, expired) with a completed run.
    // A non-terminal row here means bookkeeping never landed; fail loudly
    // instead of reporting a success that has no report behind it.
    if (terminalRow.includes(row.status)) return { ...base, status: 'completed',
      result: reportToolResult.parse({ isError: true, content: [{ type: 'text', text: row.reason ?? 'The report could not finish. Start a new report run.' }] }) };
    return { ...base, status: 'failed', error: { code: -32603, message: 'Report completion could not be verified.' } };
  }
  if (wf === 'errored') {
    return { ...base, status: 'failed',
      error: { code: -32603, message: 'The report could not finish after retries. Start a new report run.' } };
  }
  if (wf === 'terminated') {
    return { ...base, status: 'cancelled', statusMessage: row.reason ?? 'The task was cancelled.' };
  }
  // The size gate is detected from the durable row, not from the Workflow's
  // parked status name (miniflare reports a parked waitForEvent as paused,
  // production as waiting). Only this Workflow writes current_step, so a
  // pending run sitting at the gate is necessarily parked on the confirm
  // event: it cannot proceed any other way. (The run status is already
  // 'running' here: initialize flipped it from 'pending' before the gate.)
  if (row.current_step === SIZE_CONFIRM_KEY && !terminalRow.includes(row.status)) {
    return { ...base, status: 'input_required', pollIntervalMs: POLL_INTERVAL_MS,
      statusMessage: sizeConfirmMessage(row.year, row.months),
      inputRequests: sizeConfirmInput(row.year, row.months) };
  }
  if (wf === 'waiting') {
    // The only wait answerable through tasks/update is the starter's own
    // size confirmation above. The admin approval wait stays on the fallback
    // tool (approve_report), so it reports as working, never input_required.
    if (row.status === 'waiting') {
      return { ...base, status: 'working', pollIntervalMs: POLL_INTERVAL_MS,
        statusMessage: 'Waiting for a company admin to approve the report (approve_report).' };
    }
  }
  // queued, running, paused, waitingForPause, unknown: real progress comes
  // from the Workflow's durable steps, never from memory.
  const pages = row.current_step.startsWith('read-page-') ? await pagesRead(runId) : null;
  return { ...base, status: 'working', pollIntervalMs: POLL_INTERVAL_MS,
    statusMessage: pages === null
      ? `Report step ${row.current_step} in progress.`
      : `Reading orders (step ${row.current_step}, ${pages} pages saved so far).` };
}

const taskBase = z.strictObject({
  taskId: z.uuid(), createdAt: z.iso.datetime(), lastUpdatedAt: z.iso.datetime(), ttlMs: z.number().int().nonnegative().nullable(),
  statusMessage: z.string().max(500).optional(), pollIntervalMs: z.number().int().positive().optional(),
});
const pendingInput = z.strictObject({ method: z.literal('elicitation/create'), params: z.strictObject({
  mode: z.literal('form'), message: z.string().max(500), requestedSchema: z.strictObject({
    type: z.literal('object'), properties: z.strictObject({ confirm: z.strictObject({
      type: z.literal('boolean'), title: z.string(), description: z.string(),
    }) }), required: z.array(z.literal('confirm')).length(1),
  }),
}) });
const taskCompleteBase = taskBase.extend({ resultType: z.literal('complete') });
const getTaskResult = z.discriminatedUnion('status', [
  taskCompleteBase.extend({ status: z.literal('working') }), taskCompleteBase.extend({ status: z.literal('cancelled') }),
  taskCompleteBase.extend({ status: z.literal('input_required'), inputRequests: z.record(z.string(), pendingInput) }),
  taskCompleteBase.extend({ status: z.literal('completed'), result: reportToolResult }),
  taskCompleteBase.extend({ status: z.literal('failed'), error: z.strictObject({ code: z.number().int(), message: z.string().max(500) }) }),
]);
const createTaskResult = taskBase.extend({ resultType: z.literal('task'), status: z.literal('working') });

export async function getTaskResultFor(runId: string): Promise<z.infer<typeof getTaskResult>> {
  const { taskId } = getTaskParams.parse({ taskId: runId });
  const view = await taskView(taskId);
  return getTaskResult.parse({ ...view, resultType: 'complete' });
}

export async function cancelTaskResultFor(runId: string): Promise<{ resultType: 'complete' }> {
  const { taskId } = getTaskParams.parse({ taskId: runId });
  const ctx = tenant();
  const row = await readTaskRow(taskId);
  if (row.user_id !== ctx.userId && ctx.role !== 'admin') throw new TaskNotFound('Task not found.');
  if (!terminalRow.includes(row.status)) {
    const wf = await workflowStatus(taskId);
    // A finished or failed run reports itself; there is nothing to stop.
    if (wf !== 'complete' && wf !== 'errored') {
      await requireAuthority(ctx);
      await terminateTask(taskId);
      await forTenant(ctx, async (db, org) => {
        await requireAuthority(ctx);
        await db.query(`UPDATE sales.report_runs SET status='cancelled',
          reason=coalesce(reason,'The task was cancelled before it finished.'),
          finished_at=coalesce(finished_at,now()),updated_at=now()
          WHERE org_id=$1 AND run_id=$2 AND status NOT IN ('done','expired','refused','failed','cancelled')`,
          [org, taskId]);
      }, 'write');
    }
  }
  return { resultType: 'complete' };
}

export async function updateTaskResultFor(runId: string, inputResponses: unknown): Promise<{ resultType: 'complete' }> {
  const { taskId, inputResponses: responses } = updateTaskParams.parse({ taskId: runId, inputResponses });
  const ctx = tenant();
  const row = await readTaskRow(taskId);
  // Unknown keys (or a task that is no longer waiting) are acknowledged and
  // ignored, per the spec: the client may retry a satisfied response.
  if (responses[SIZE_CONFIRM_KEY] === undefined) return { resultType: 'complete' };
  if (!(row.current_step === SIZE_CONFIRM_KEY && !terminalRow.includes(row.status))) return { resultType: 'complete' };
  // The answer must come from the same company (enforced by the tenant-scoped
  // lookup above) and the same user who started the task.
  if (ctx.userId !== row.user_id) {
    throw new ReportInputError('Only the report starter can answer this confirmation.');
  }
  const response = taskInputResponse.parse(responses[SIZE_CONFIRM_KEY]);
  const current = await resolveTenant(env.AUTH_DB, ctx.userId, ctx.orgId);
  if (!current || current.binding !== ctx.binding) {
    await cancelIfStarterGone(taskId, row);
    return { resultType: 'complete' };
  }
  const confirmed = response.action === 'accept' && response.content.confirm === true;
  try {
    const workflow = await observeOperation('workflow.get',ctx,()=>env.SALES_REPORT.get(taskId));
    await requireAuthority(ctx);
    await observeOperation('workflow.signal',ctx,()=>workflow.sendEvent({
      type: SIZE_CONFIRM_EVENT, payload: { confirmed, confirmerId: ctx.userId },
    }));
  } catch {
    throw new ReportInputError('Confirmation delivery was not confirmed. Check the task; if it is still waiting, send the answer again.');
  }
  return { resultType: 'complete' };
}

function toTaskError(error: unknown): { code: number; message: string } {
  if (error instanceof TaskNotFound) return { ...TASK_NOT_FOUND };
  if (error instanceof TaskCancellationError) return { code: -32603, message: error.message };
  if (error instanceof z.ZodError) return { code: -32602, message: 'Invalid task params.' };
  if (error instanceof ReportInputError) return { code: -32602, message: error.message };
  return { code: -32603, message: 'The task request could not be completed.' };
}

export async function handleTaskMethod(method: string, params: unknown): Promise<Record<string, unknown>> {
  if (method === 'tasks/get') {
    const { taskId } = getTaskParams.parse(params ?? {});
    return getTaskResultFor(taskId);
  }
  if (method === 'tasks/update') {
    const parsed = updateTaskParams.parse(params ?? {});
    return updateTaskResultFor(parsed.taskId, parsed.inputResponses);
  }
  if (method === 'tasks/cancel') {
    const { taskId } = getTaskParams.parse(params ?? {});
    return cancelTaskResultFor(taskId);
  }
  throw new TaskNotFound('Task not found.');
}

const capabilitiesKey = 'io.modelcontextprotocol/clientCapabilities';
const versionKey = 'io.modelcontextprotocol/protocolVersion';
const envelope = z.looseObject({
  [versionKey]: z.literal('2026-07-28'),
  [capabilitiesKey]: z.looseObject({ extensions: z.record(z.string(), z.record(z.string(), z.json())).optional() }),
});
const rpcRequest = z.looseObject({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]), method: z.string(),
  params: z.looseObject({ _meta: envelope }),
});
// Only these extension requests bypass the SDK. Auth, membership and response
// security headers are still owned by index.ts; other tools retain SDK behavior.
export async function maybeHandleTaskMethod(request: Request): Promise<Response | null> {
  let body: unknown;
  try { body = await request.clone().json(); }
  catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { method, params, id } = body as { method?: unknown; params?: unknown; id?: unknown };
  const meta = z.object({ _meta: envelope }).safeParse(params);
  const extensions = meta.success ? meta.data._meta[capabilitiesKey].extensions : undefined;
  const supportsTasks = !!extensions && Object.hasOwn(extensions, TASK_EXTENSION) && Object.keys(extensions[TASK_EXTENSION]).length === 0;
  const tool = z.object({ name: z.literal('generate_sales_report'), arguments: reportInput.extend(confirmationFields) }).safeParse(params);
  const taskMethod = typeof method === 'string' && (TASK_METHODS as readonly string[]).includes(method);
  if (!taskMethod && !(method === 'tools/call' && supportsTasks && z.object({ name: z.literal('generate_sales_report') }).safeParse(params).success)) return null;
  const replyId = typeof id === 'string' || typeof id === 'number' ? id : null;
  try {
    if (!rpcRequest.safeParse(body).success) return Response.json({ jsonrpc: '2.0', id: replyId,
      error: { code: -32600, message: 'Invalid task request envelope.' } }, { status: 400 });
    const name = taskMethod ? getTaskParams.parse(params).taskId : 'generate_sales_report';
    if (request.method !== 'POST' || request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      !request.headers.get('Accept')?.includes('application/json') || !request.headers.get('Accept')?.includes('text/event-stream') ||
      request.headers.get('MCP-Protocol-Version') !== '2026-07-28' || request.headers.get('Mcp-Method') !== method || request.headers.get('Mcp-Name') !== name) {
      return Response.json({ jsonrpc: '2.0', id: replyId, error: { code: -32020, message: 'Invalid task request headers.' } }, { status: 400 });
    }
    if (!supportsTasks) return Response.json({ jsonrpc: '2.0', id, error: { code: -32021, message: 'Tasks capability is required.',
      data: { requiredCapabilities: { extensions: { [TASK_EXTENSION]: {} } } } } }, { status: 400 });
    if (!taskMethod) {
      if (!tool.success) throw tool.error;
      const limited = await writeLimit(); if (limited) throw new ReportInputError(limited);
      const values = params as Record<string,unknown>;
      if (values.requestState !== undefined && typeof values.requestState !== 'string') throw new ReportInputError('Invalid confirmation state.');
      const context = {mcpReq:{method,envelope:values._meta,inputResponses:values.inputResponses,
        requestState:()=>values.requestState}} as ServerContext;
      const pending = await billingGuard('generate_sales_report',tool.data.arguments,context,true);
      if (pending) return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...pending}});
      const { runId, warning } = await startTaskReport(tool.data.arguments.year, tool.data.arguments.months);
      const row = await readTaskRow(runId);
      return Response.json({ jsonrpc: '2.0', id, result: createTaskResult.parse({
        resultType: 'task', taskId: runId, status: 'working', createdAt: iso(row.created_at), lastUpdatedAt: iso(row.updated_at),
        ttlMs: null, pollIntervalMs: POLL_INTERVAL_MS, statusMessage: warning ?? 'Report starting. Poll tasks/get for progress.',
      }) });
    }
    if (method !== 'tasks/get') { const limited = await writeLimit(); if (limited) throw new ReportInputError(limited); }
    if (method === 'tasks/cancel') {
      const values = params as Record<string, unknown>;
      const { taskId } = getTaskParams.parse(values);
      const row = await readTaskRow(taskId), actor = tenant();
      if (row.user_id !== actor.userId && actor.role !== 'admin') throw new TaskNotFound('Task not found.');
      // The Tasks adapter precedes SDK dispatch. This small context carries
      // only MRTR metadata; identity/authority still come from verified ALS
      // and D1, never from this client's envelope.
      const context = { mcpReq: { method, envelope: values._meta, inputResponses: values.inputResponses,
        requestState: () => values.requestState } } as ServerContext;
      if (values.requestState !== undefined && typeof values.requestState !== 'string') throw new ReportInputError('Invalid confirmation state.');
      await billingGuard('tasks/cancel',values,context);
      const pending = await confirmationGate('tasks/cancel', values, context);
      if (pending) return Response.json({ jsonrpc:'2.0', id, result: { resultType:'complete', ...pending } });
    }
    return Response.json({ jsonrpc: '2.0', id, result: await handleTaskMethod(method, params) });
  } catch (error) {
    return Response.json({ jsonrpc: '2.0', id: replyId, error: toTaskError(error) });
  }
}
