import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { setupAuthFor, approvedRequest as request, token } from './fixtures';
import { tenantContext, resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { startImport, importStatus, consumeImport, consumeQueue, messageSchema, parseCsv, temporary, type ImportMessage } from '../src/imports';

const org = 'import-integration';
const header = 'customer_id,ordered_on,product_id,quantity\n';
const good = '902,2026-12-10,902,2';
const csv = (rows: string[]) => header + rows.join('\n');
async function asUser<T>(action: () => Promise<T>, user = 'user-a', company = org) {
  const ctx = await resolveTenant(env.AUTH_DB, user, company);
  if (!ctx) throw new Error('Missing fixture tenant');
  return tenantContext.run(ctx, action);
}
async function create(rows: string[]) {
  return asUser(async () => {
    const job = await startImport(csv(rows));
    return { job, message: { tenant: { orgId: org, userId: 'user-a', requestId: crypto.randomUUID() }, importId: job.importId, rows: parseCsv(csv(rows)) } satisfies ImportMessage };
  });
}
beforeEach(async () => { await setupAuthFor([org, 'tenancy-enterprise']); });

it('advertises required nullable reason as anyOf branches with single types', async () => {
  const response = await request('tools/list', {}, await token('user-a', org));
  expect(response.status).toBe(200);
  const rpc = await response.json<{ result: { tools: { name: string; outputSchema: { properties: Record<string, unknown>; required: string[] } }[] } }>();
  const status = rpc.result.tools.find(tool => tool.name === 'get_import_status');
  expect(status).toBeDefined();
  expect(status!.outputSchema.properties.reason).toEqual({ anyOf: [
    { type: 'string', description: 'Why the import was refused.' },
    { type: 'null', description: 'The import has no refusal reason.' },
  ] });
  expect(status!.outputSchema.required).toContain('reason');
});

it('rejects oversized CSV and malformed quoting', () => {
  expect(() => parseCsv('x'.repeat(32769))).toThrow('32,768');
  expect(() => parseCsv(header + '"unfinished')).toThrow('unclosed');
  expect(() => parseCsv(header + '"902"oops,2026-12-10,902,2')).toThrow('Malformed CSV quoting');
});

it.each([
  ['plain LF', '\n', ''],
  ['CRLF', '\r\n', ''],
  ['BOM with LF', '\n', '\uFEFF'],
  ['BOM with CRLF', '\r\n', '\uFEFF'],
])('accepts %s input', (_name, newline, bom) => {
  expect(parseCsv(bom + header.trimEnd() + newline + good + newline)).toEqual([
    { number: 1, cells: ['902', '2026-12-10', '902', '2'] },
  ]);
});

it.each(['\n', '\r\n'])('trims header names and values with %j line endings', newline => {
  const input = '\uFEFF customer_id , ordered_on , product_id , quantity \t' + newline
    + ' 902 , 2026-12-10 , 902 , 2 \t' + newline
    + ' "902" , "2026-12-10" , "902" , "2" \t' + newline;
  expect(parseCsv(input)).toEqual([
    { number: 1, cells: ['902', '2026-12-10', '902', '2'] },
    { number: 2, cells: ['902', '2026-12-10', '902', '2'] },
  ]);
});

it.each(['company_id', 'user_id', 'org_id', 'orgId', 'userId'])('forbids the %s identity column after normalization', column => {
  expect(() => parseCsv('\uFEFF ' + header.trimEnd() + ' , ' + column + ' \r\n' + good + ',foreign\r\n')).toThrow('Company and user columns are forbidden');
  expect(() => parseCsv(' customer_id , ordered_on , product_id , ' + column + ' \n' + good)).toThrow('Company and user columns are forbidden');
});

it('same batch twice creates exactly one order per row, using real forced RLS', async () => {
  const { job, message } = await create([good, good]);
  await consumeImport(message); await consumeImport(message);
  const status = await asUser(() => importStatus(job.importId));
  expect(status).toMatchObject({ rowsDone: 2, rowsFailed: 0, finished: true });
  await asUser(async () => {
    const ctx = (await resolveTenant(env.AUTH_DB, 'user-a', org))!;
    const result = await forTenant(ctx, db => db.query('SELECT count(DISTINCT o.order_id)::integer AS n FROM sales.orders o JOIN sales.import_rows r USING (org_id,order_id) WHERE r.import_id=$1', [job.importId]));
    expect(result.rows[0].n).toBe(2);
  });
});

it('bad data fails only that row; valid rows commit and failed reasons are visible', async () => {
  const { job, message } = await create([good, '902,2026-02-30,902,2', '902,2026-12-10,902,-1', '999999,2026-12-10,902,1', good, Array(25).fill('bad').join(',')]);
  await consumeImport(messageSchema.parse(message));
  expect(await asUser(() => importStatus(job.importId))).toMatchObject({ rowsDone: 2, rowsFailed: 4, finished: true, failures: [{ row: 2 }, { row: 3 }, { row: 4 }, { row: 6 }] });
});

it('company A envelope cannot update a company B import, even on the shared database', async () => {
  const { job, message } = await create([good]);
  await consumeImport({ ...message, tenant: { ...message.tenant, orgId: 'tenancy-enterprise' } });
  expect(await asUser(() => importStatus(job.importId))).toMatchObject({ rowsDone: 0, rowsFailed: 0, finished: false });
  const { job: foreign, message: foreignMessage } = await create(['799,2026-12-10,799,1']);
  await consumeImport(foreignMessage);
  expect(await asUser(() => importStatus(foreign.importId))).toMatchObject({ rowsDone: 0, rowsFailed: 1 });
});

it.each(['removed', 'demoted'])('remaining batches are refused after initiating admin is %s', async change => {
  const { job, message } = await create([good, good]);
  await consumeImport({ ...message, rows: message.rows.slice(0, 1) });
  if (change === 'removed') await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(org, 'user-a').run();
  else await env.AUTH_DB.prepare("UPDATE member SET role='member' WHERE organizationId=? AND userId=?").bind(org, 'user-a').run();
  await consumeImport({ ...message, rows: message.rows.slice(1) });
  // Restore read access solely to inspect the recorded refusal.
  if (change === 'removed') await env.AUTH_DB.prepare("INSERT INTO member (id,organizationId,userId,role,createdAt) VALUES ('restored',?,?,'admin',?)").bind(org, 'user-a', Date.now()).run();
  expect(await asUser(() => importStatus(job.importId))).toMatchObject({ rowsDone: 1, rowsFailed: 1, finished: true, refused: true, reason: expect.stringContaining('no longer an admin') });
});

it('status is private to the initiating user and company, through the MCP tool too', async () => {
  const { job } = await create([good]);
  await expect(asUser(() => importStatus(job.importId), 'user-b')).rejects.toThrow('not found');
  await expect(asUser(() => importStatus(job.importId), 'user-a', 'tenancy-enterprise')).rejects.toThrow('not found');
  const response = await request('tools/call', { name: 'get_import_status', arguments: { importId: job.importId } }, await token('user-b', org));
  expect(await response.text()).toContain('Import not found');
});

it('DLQ dispatch finishes pending rows and preserves already committed outcomes', async () => {
  const { job, message } = await create([good, good]);
  await consumeImport({ ...message, rows: message.rows.slice(0, 1) });
  let acked = false;
  await consumeQueue({ queue: 'learn-mcp-step-18-order-imports-dlq', metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } }, messages: [{ id: 'dlq', timestamp: new Date(), body: message, attempts: 4, ack() { acked = true; }, retry() { throw new Error('unexpected retry'); } }], ackAll() {}, retryAll() {} });
  expect(acked).toBe(true);
  expect(await asUser(() => importStatus(job.importId))).toMatchObject({ rowsDone: 1, rowsFailed: 1, finished: true, failures: [{ row: 2, reason: expect.stringContaining('exhausted') }] });
});

it('only transient errors are classified for order-write retries', () => {
  expect(temporary({ code: '08006' })).toBe(true);
  expect(temporary({ code: '40001' })).toBe(true);
  expect(temporary({ code: 'ECONNRESET' })).toBe(true);
  expect(temporary({ code: '23503' })).toBe(false);
  expect(temporary({ code: '42501' })).toBe(false);
});
