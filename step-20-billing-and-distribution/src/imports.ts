import { entitlement, jobVersion } from './billing';
import { z } from 'zod';
import { env } from 'cloudflare:workers';
import { forTenant } from './postgres';
import { resolveTenant, tenant, tenantContext, type TenantContext } from './tenant';
import { saveOrder, SalesInputError } from './orders';
import { createInput } from './order-schema';
import { AuthorityRefused, requireAuthority } from './authority';
import { observeOperation, diagnostic } from './observability';

export const MAX_CSV_BYTES = 32_768;
const header = ['customer_id', 'ordered_on', 'product_id', 'quantity'];
const identity = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const envelope = z.strictObject({ orgId: identity, userId: identity, requestId: identity });
// A bad CSV row may have many extra columns. Keep it inside the message so the
// consumer can record that row as failed without discarding its valid neighbors.
export const messageSchema = z.strictObject({ tenant: envelope, importId: z.uuid(), rows: z.array(z.strictObject({ number: z.number().int().min(1).max(1000), cells: z.array(z.string().max(MAX_CSV_BYTES)).max(MAX_CSV_BYTES) })).min(1).max(50) })
  .refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 131072, 'Import message exceeds the size limit.');
export type ImportMessage = z.infer<typeof messageSchema>;
export class ImportInputError extends Error {}

// RFC 4180 quoting, including commas, escaped quotes and CRLF. CSV is data only.
export function parseCsv(csv: string) {
  if (new TextEncoder().encode(csv).length > MAX_CSV_BYTES) throw new ImportInputError('CSV exceeds 32,768 UTF-8 bytes. Split it into smaller imports.');
  csv = csv.replace(/^\uFEFF/, '');
  const records: string[][] = []; let row: string[] = [], cell = '', quoted = false, closed = false;
  const field = () => { row.push(cell.trim()); cell = ''; closed = false; };
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === ',' || c === '\n' || c === '\r') {
      field();
      if (c !== ',') { records.push(row); row = []; if (c === '\r' && csv[i + 1] === '\n') i++; }
    } else if (c === '"' && !cell.trim() && !closed) { cell = ''; quoted = true; }
    else if (closed && /\s/.test(c)) continue;
    else { if (closed || c === '"') throw new ImportInputError('Malformed CSV quoting.'); cell += c; }
  }
  if (quoted) throw new ImportInputError('CSV has an unclosed quoted field.');
  if (cell || row.length || closed) { field(); records.push(row); }
  const first = records.shift();
  if (first?.join(',') !== header.join(',') || first.length !== 4) throw new ImportInputError('Expected header: customer_id,ordered_on,product_id,quantity. Company and user columns are forbidden.');
  if (!records.length || records.length > 1000) throw new ImportInputError('Provide 1–1,000 data rows.');
  return records.map((cells, i) => ({ number: i + 1, cells }));
}

export async function startImport(csv: string) {
  const rows = parseCsv(csv), ctx = tenant();
  if (ctx.role !== 'admin') throw new ImportInputError('Only company admins may import orders.');
  const importId = crypto.randomUUID();
  await forTenant(ctx, async (db, org) => {
    await requireAuthority(ctx, 'admin');
    await db.query('INSERT INTO sales.imports (org_id, import_id, user_id, total_rows, billing_version) VALUES ($1,$2,$3,$4,$5)', [org, importId, ctx.userId, rows.length,await jobVersion(db,ctx)]);
    await db.query('INSERT INTO sales.import_rows (org_id, import_id, row_number) SELECT $1,$2, generate_series(1,$3::integer)', [org, importId, rows.length]);
  }, 'write');
  try {
    for (let i = 0; i < rows.length; i += 50) {
      await requireAuthority(ctx, 'admin');
      await observeOperation('queue.send',ctx,()=>env.ORDER_IMPORTS.send({ tenant: { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId }, importId, rows: rows.slice(i, i + 50) }));
    }
  } catch {
    // Preserve committed outcomes if a partial enqueue succeeded; close everything else.
    await forTenant(ctx, async db => {
      await db.query('SELECT import_id FROM sales.imports WHERE org_id=$1 AND import_id=$2 FOR UPDATE', [ctx.orgId, importId]);
      await db.query("UPDATE sales.import_rows SET state='failed',reason='Queue publication failed; submit these rows in a new import.' WHERE org_id=$1 AND import_id=$2 AND state='pending'", [ctx.orgId, importId]);
    }, 'write');
    return { importId, totalRows: rows.length, warning: 'Queue publication failed. Check status before starting another import.' };
  }
  return { importId, totalRows: rows.length };
}

export function temporary(error: unknown): boolean {
  const e = error as { code?: string; message?: string };
  return /^(08|40|53|57)/.test(e?.code ?? '') || ['55P03','ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','ENOTFOUND','EAI_AGAIN'].includes(e?.code ?? '') || /timeout|connection.*(closed|terminated|reset)|network|fetch failed|D1_ERROR.*(busy|unavailable)/i.test(e?.message ?? '');
}

// Route bookkeeping even after membership removal, using the current trusted
// tenant registry. Never infer routing from CSV or a captured role/tier.
async function queueRoute(msg: ImportMessage): Promise<TenantContext> {
  const route = await env.AUTH_DB.prepare('SELECT tier, database_binding AS binding FROM tenants WHERE org_id=?').bind(msg.tenant.orgId).first<{ tier: string; binding: string }>();
  if (route?.tier === 'shared' && route.binding === 'HYPERDRIVE') return { ...msg.tenant, role: 'member', tier: 'shared', binding: 'HYPERDRIVE' };
  if (route?.tier === 'enterprise' && route.binding === 'HYPERDRIVE_ENTERPRISE') return { ...msg.tenant, role: 'member', tier: 'enterprise', binding: 'HYPERDRIVE_ENTERPRISE' };
  throw new Error('Import tenant route is unavailable.');
}

export async function consumeImport(msg: ImportMessage, deadLetter = false, terminalReason?: string) {
  const ctx = await queueRoute(msg);
  await tenantContext.run(ctx, () => forTenant(ctx, async (db, org) => {
    const { rows: [job] } = await db.query('SELECT user_id, state,billing_version FROM sales.imports WHERE org_id=$1 AND import_id=$2 FOR UPDATE', [org, msg.importId]);
    if (!job || job.user_id !== msg.tenant.userId) return; // Foreign or forged envelope: no writes.
    if (job.state === 'refused') return;
    for (const row of msg.rows) {
      const { rows: [stored] } = await db.query('SELECT state FROM sales.import_rows WHERE org_id=$1 AND import_id=$2 AND row_number=$3', [org, msg.importId, row.number]);
      if (!stored || stored.state !== 'pending') continue;
      const current = await resolveTenant(env.AUTH_DB, msg.tenant.userId, org);
      const cancelled = (await entitlement(db,org)).version !== job.billing_version;
      if (cancelled || !current || current.role !== 'admin' || current.binding !== ctx.binding) {
        const reason = cancelled ? 'Import refused: company entitlement changed or subscription cancelled.' : 'Import refused: initiating user is no longer an admin member of this company, or its database route changed.';
        await db.query("UPDATE sales.imports SET state='refused',reason=$3 WHERE org_id=$1 AND import_id=$2", [org, msg.importId, reason]);
        await db.query("UPDATE sales.import_rows SET state='failed',reason=$3 WHERE org_id=$1 AND import_id=$2 AND state='pending'", [org, msg.importId, reason]);
        return;
      }
      let reason = terminalReason ?? (deadLetter ? 'Temporary processing errors exhausted queue retries.' : undefined);
      let orderId: number | undefined;
      if (!reason) {
        await db.query('SAVEPOINT import_row');
        try {
          const [customer, orderedOn, product, quantity] = row.cells;
          if (row.cells.length !== 4 || ![customer, product, quantity].every(v => /^\d+$/.test(v))) throw new SalesInputError('Expected four columns, numeric customer/product IDs and a positive integer quantity.');
          const parsed = createInput.safeParse({ customerId: Number(customer), orderedOn, items: [{ productId: Number(product), quantity: Number(quantity) }] });
          if (!parsed.success) throw new SalesInputError('Invalid date, ID or quantity (use YYYY-MM-DD and 1–10,000 units).');
          orderId = (await saveOrder(db, org, parsed.data, undefined, 'admin')).orderId;
        } catch (error) {
          await db.query('ROLLBACK TO SAVEPOINT import_row');
          if (error instanceof AuthorityRefused) {
            await db.query('RELEASE SAVEPOINT import_row');
            const refused = 'Import refused: initiating user is no longer an admin member of this company, or its database route changed.';
            await db.query("UPDATE sales.imports SET state='refused',reason=$3 WHERE org_id=$1 AND import_id=$2", [org, msg.importId, refused]);
            await db.query("UPDATE sales.import_rows SET state='failed',reason=$3 WHERE org_id=$1 AND import_id=$2 AND state='pending'", [org, msg.importId, refused]);
            return;
          }
          if (!(error instanceof SalesInputError)) throw error;
          reason = error.message;
        }
        await db.query('RELEASE SAVEPOINT import_row');
      }
      await db.query('UPDATE sales.import_rows SET state=$4,reason=$5,order_id=$6 WHERE org_id=$1 AND import_id=$2 AND row_number=$3', [org, msg.importId, row.number, reason ? 'failed' : 'done', reason ?? null, orderId ?? null]);
    }
  }, 'write'));
}

export async function consumeQueue(batch: MessageBatch<unknown>) {
  if (!/^learn-mcp-step-20(?:-staging|-production)?-order-imports(?:-dlq)?$/.test(batch.queue)) throw new Error('Unexpected queue.');
  for (const message of batch.messages) {
    const parsed = messageSchema.safeParse(message.body);
    if (!parsed.success) { diagnostic('queue.invalid','ValidationError'); message.ack(); continue; }
    try {
      await observeOperation('queue.consume',parsed.data.tenant,()=>consumeImport(parsed.data, batch.queue.endsWith('-dlq')));
      message.ack();
    } catch (error) {
      if (temporary(error)) { message.retry({ delaySeconds: 30 }); continue; }
      // Do not retry permanent data/configuration errors as order writes.
      // If bookkeeping itself fails, leave the message unacknowledged for DLQ.
      await consumeImport(parsed.data, true, 'Permanent processing error. Contact the administrator before resubmitting.');
      message.ack();
    }
  }
}

export async function importStatus(importId: string) {
  const ctx = tenant();
  return forTenant(ctx, async (db, org) => {
    const { rows: [job] } = await db.query('SELECT total_rows, state, reason FROM sales.imports WHERE org_id=$1 AND import_id=$2 AND user_id=$3', [org, importId, ctx.userId]);
    if (!job) throw new ImportInputError('Import not found for the signed-in user.');
    const { rows: [counts] } = await db.query("SELECT count(*) FILTER (WHERE state='done')::integer AS done, count(*) FILTER (WHERE state='failed')::integer AS failed, count(*) FILTER (WHERE state='pending')::integer AS pending FROM sales.import_rows WHERE org_id=$1 AND import_id=$2", [org, importId]);
    const { rows: failures } = await db.query("SELECT row_number AS row, reason FROM sales.import_rows WHERE org_id=$1 AND import_id=$2 AND state='failed' ORDER BY row_number LIMIT 10", [org, importId]);
    return { importId, totalRows: job.total_rows as number, rowsDone: counts.done as number, rowsFailed: counts.failed as number, finished: counts.pending === 0, refused: job.state === 'refused', reason: job.reason as string | null, failures: failures as { row: number; reason: string }[], failuresOmitted: Math.max(0, counts.failed - failures.length) };
  });
}
