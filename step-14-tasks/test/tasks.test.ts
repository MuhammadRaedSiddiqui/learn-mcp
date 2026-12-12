import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { setupAuthFor, request, token } from './fixtures';
import { resolveTenant, tenantContext } from '../src/tenant';
import { startTaskReport } from '../src/reports';

const org = 'task-tenant-a', other = 'task-tenant-b';
async function asUser<T>(fn: () => Promise<T>, user = 'user-a', company = org) {
  const ctx = await resolveTenant(env.AUTH_DB, user, company);
  if (!ctx) throw new Error('Missing test identity.');
  return tenantContext.run(ctx, fn);
}
async function taskCall(method: string, params: Record<string, unknown>, user = 'user-a', company = org) {
  const response = await request(method, params, await token(user, company));
  const text = await response.text();
  let rpc: unknown;
  try { rpc = JSON.parse(text); } catch { rpc = { raw: text }; }
  return { status: response.status, rpc: rpc as { result?: any; error?: any } };
}
async function toolCall(name: string, args: Record<string, unknown>, user = 'user-a', company = org) {
  const { rpc } = await taskCall('tools/call', { name, arguments: args }, user, company);
  if (rpc.error) throw new Error(`tool ${name} failed: ${JSON.stringify(rpc.error)}`);
  if (rpc.result?.isError) throw new Error(`tool ${name} isError: ${JSON.stringify(rpc.result)}`);
  return rpc.result?.structuredContent;
}
async function wfStatus(runId: string): Promise<string> {
  try {
    const runtime = await (await env.SALES_REPORT.get(runId)).status() as { status?: unknown };
    return typeof runtime.status === 'string' ? runtime.status : 'unknown';
  } catch { return 'unknown'; }
}
async function waitFor(check: () => Promise<boolean>, label: string, timeoutMs = 20000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
}
async function startTaskViaTool(year = 2026, months = 12, user = 'user-a', company = org): Promise<string> {
  const out = await toolCall('generate_sales_report', { year, months }, user, company);
  expect(out.status).toBe('working');
  expect(out.pollIntervalMs).toBe(2000);
  return out.taskId as string;
}
async function taskStatusOf(taskId: string, user = 'user-a', company = org) {
  const { rpc } = await taskCall('tasks/get', { taskId }, user, company);
  if (rpc.error) throw new Error(`tasks/get failed: ${JSON.stringify(rpc.error)}`);
  return rpc.result;
}
beforeEach(async () => {
  await setupAuthFor([org, other]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind(other).run();
});
afterEach(() => vi.restoreAllMocks());

it('refuses foreign task IDs exactly like unknown IDs, before touching the Workflow binding', async () => {
  const { runId } = await asUser(() => startTaskReport(2026, 12));
  const get = vi.spyOn(env.SALES_REPORT, 'get');
  const unknownId = crypto.randomUUID();
  const foreignGet = await taskCall('tasks/get', { taskId: runId }, 'user-a', other);
  const unknownGet = await taskCall('tasks/get', { taskId: unknownId }, 'user-a', other);
  expect(foreignGet.rpc).toEqual(unknownGet.rpc);
  expect(foreignGet.rpc.error).toEqual({ code: -32001, message: 'Task not found.' });
  const foreignCancel = await taskCall('tasks/cancel', { taskId: runId }, 'user-a', other);
  const unknownCancel = await taskCall('tasks/cancel', { taskId: unknownId }, 'user-a', other);
  expect(foreignCancel.rpc).toEqual(unknownCancel.rpc);
  expect(foreignCancel.rpc.error).toEqual({ code: -32001, message: 'Task not found.' });
  expect(get).not.toHaveBeenCalled();
});

it('cancelling a task terminates its Workflow run and reports cancelled', async () => {
  const taskId = await startTaskViaTool(2026, 12);
  await waitFor(async () => ['running', 'waiting', 'paused', 'waitingForPause'].includes(await wfStatus(taskId)), 'workflow to start');
  const cancelled = await taskCall('tasks/cancel', { taskId });
  expect(cancelled.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await wfStatus(taskId)) === 'terminated', 'workflow to terminate');
  const view = await taskStatusOf(taskId);
  expect(view.status).toBe('cancelled');
  expect(view.resultType).toBe('complete');
  expect(String(view.statusMessage)).toMatch(/cancel/i);
});

it('removing the starter during input_required cancels the task with a clear reason', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(org, 'user-a').run();
  // The removed user cannot answer anymore: membership is re-checked per request.
  const denied = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept' } } }, 'user-a', org);
  expect(denied.status).toBe(403);
  // The next poll by a remaining member cancels instead of hanging.
  const after = await taskCall('tasks/get', { taskId }, 'user-b', org);
  expect(after.rpc.result.status).toBe('cancelled');
  expect(String(after.rpc.result.statusMessage)).toMatch(/no longer a member/);
});

it('only the starter can answer; an accept resumes the task to a completed report', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  const gate = await (async () => {
    await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
    return taskStatusOf(taskId);
  })();
  // The elicitation states the size of the oversized report.
  expect(gate.inputRequests['size-confirm'].params.message).toMatch(/18 months/);
  expect(gate.inputRequests['size-confirm'].method).toBe('elicitation/create');
  // A different member of the same company cannot answer for the starter.
  const wrong = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept' } } }, 'user-b', org);
  expect(wrong.rpc.error).toMatchObject({ code: -32602 });
  // The starter accepts; the Workflow resumes to the admin approval wait.
  const ok = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }, 'user-a', org);
  expect(ok.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await toolCall('get_report_status', { runId: taskId })).status === 'waiting', 'approval wait');
  await toolCall('approve_report', { runId: taskId });
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'completed', 'report completion');
  const done = await taskStatusOf(taskId);
  expect(done.resultType).toBe('complete');
  expect(done.result.structuredContent.summary.year).toBe(2026);
  expect(done.result.structuredContent.months).toBe(18);
  expect(done.result.structuredContent.summary.orders).toBeGreaterThanOrEqual(0);
});

it('a decline at the size gate cancels the task', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const ok = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'decline' } } }, 'user-a', org);
  expect(ok.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'cancelled', 'task cancellation');
  expect(String((await taskStatusOf(taskId)).statusMessage)).toMatch(/cancel/i);
});

it('fallback tools still start, track and approve a report', async () => {
  const { runId } = await toolCall('start_sales_report', { year: 2026 });
  await waitFor(async () => (await toolCall('get_report_status', { runId })).status === 'waiting', 'approval wait');
  const approval = await toolCall('approve_report', { runId });
  expect(approval.approvalSent).toBe(true);
  await waitFor(async () => (await toolCall('get_report_status', { runId })).status === 'done', 'report completion');
  const done = await toolCall('get_report_status', { runId });
  expect(done.summary.year).toBe(2026);
});

it('generate_sales_report links the TaskStatus widget, served as sandboxed Apps HTML', async () => {
  const bearer = await token('user-a', org);
  const listed = await (await request('tools/list', {}, bearer)).json<{ result: { tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[] } }>();
  const tool = listed.result.tools.find(t => t.name === 'generate_sales_report');
  expect(tool?._meta?.ui?.resourceUri).toBe('ui://stockroom/task-status.html');
  const resource = await (await request('resources/read', { uri: 'ui://stockroom/task-status.html' }, bearer))
    .json<{ result: { contents: { text: string; mimeType: string; _meta: { ui: { csp: unknown } } }[] } }>();
  const content = resource.result.contents[0];
  expect(content.mimeType).toBe('text/html;profile=mcp-app');
  expect(content.text).toContain('<script>');
  expect(content.text).toContain('Report task');
  expect(content.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|window\.openai/);
  expect(content._meta.ui.csp).toEqual({ connectDomains: [], resourceDomains: [] });
});
