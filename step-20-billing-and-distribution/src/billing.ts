import { DurableObject, env } from 'cloudflare:workers';
import type { Client } from 'pg';
import { z } from 'zod';
import { forTenant } from './postgres';
import { tenant, tenantKey, type TenantContext } from './tenant';

export const limits = { free: 50, pro: 3000, team: 12000 };
export type Plan = keyof typeof limits;
export const listed = () => String(env.CHATGPT_LISTED) === 'true';
const row = z.object({ plan: z.enum(['free','pro','team']), version: z.number().int() });
export async function entitlement(db: Client, org: string) {
  const {rows} = await db.query('SELECT plan, version FROM sales.billing_plans WHERE org_id=$1', [org]);
  return row.parse(rows[0] ?? { plan:'free', version:0 });
}
export async function jobVersion(db: Client, ctx: TenantContext) {
  const { version } = await entitlement(db, ctx.orgId);
  if (ctx.billingVersion !== undefined && version !== ctx.billingVersion) throw Error('Entitlement changed');
  return version;
}

// The synchronous SQLite transaction contains the entire check and increment.
// A receipt refuses duplicate execution, including a retry after a lost response.
export class CompanyUsage extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, bindings: Env) {
    super(ctx, bindings);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS charges (operation TEXT PRIMARY KEY, month TEXT, units INTEGER)');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS meter (month TEXT PRIMARY KEY, used INTEGER)');
  }
  admit(operation: string, units: number, limit: number) {
    if (!operation || !Number.isSafeInteger(units) || units < 0 || !Object.values(limits).includes(limit)) throw Error('Invalid charge');
    return this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const now = new Date(), month = now.toISOString().slice(0,7);
      const reset = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)).toISOString();
      let used = Number(sql.exec('SELECT used FROM meter WHERE month=?',month).toArray()[0]?.used ?? 0);
      const duplicate = units > 0 && sql.exec('SELECT 1 FROM charges WHERE operation=?', operation).toArray().length > 0;
      const allowed = !duplicate && (units === 0 || used + units <= limit);
      if (allowed && units) {
        if (used === 0) {
          sql.exec('DELETE FROM meter WHERE month < ?',month);
          sql.exec('DELETE FROM charges WHERE month < ?',month);
        }
        used += units;
        sql.exec('INSERT INTO charges VALUES(?,?,?)',operation,month,units);
        sql.exec('INSERT OR REPLACE INTO meter VALUES(?,?)',month,used);
      }
      return { used, limit, reset, allowed, duplicate };
    });
  }
}

export async function usage(units = 0) {
  const actor = tenant();
  const {plan,version} = await forTenant(actor,entitlement);
  if (units && actor.billingVersion !== undefined && actor.billingVersion !== version) throw Error('Quote expired');
  const meter = env.COMPANY_USAGE.getByName(tenantKey(actor));
  const result = await meter.admit(actor.requestId,units,limits[plan]);
  return { ...result, plan, version };
}
export function limitMessage(view: {used:number; limit:number; reset:string}, units: number) {
  const next = listed() ? '' : tenant().role === 'admin'
    ? ' Manage your subscription outside chat: ' + new URL('/billing',env.BETTER_AUTH_URL).href
    : ' Ask a company admin about increasing your allowance.';
  return `This needs ${units} units. Your company has used ${view.used} of ${view.limit}. Try a smaller request or wait for the reset at ${view.reset}.${next}`;
}
