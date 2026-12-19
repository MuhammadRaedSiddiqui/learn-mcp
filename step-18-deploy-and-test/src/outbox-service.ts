import { env } from 'cloudflare:workers';
import { forTenant } from './postgres';
import type { TenantContext } from './tenant';

async function serviceContext(ctx: TenantContext): Promise<TenantContext> {
  const row = await env.AUTH_DB.prepare('SELECT tier,database_binding AS binding FROM tenants WHERE org_id=?').bind(ctx.orgId)
    .first<{ tier: string; binding: string }>();
  if (!row || row.binding !== ctx.binding || row.tier !== ctx.tier) throw new Error('Outbox service route changed.');
  return { ...ctx, userId: 'service:event-outbox', role: 'member' };
}
// These fixed operations are the entire service capability. Its SQL role
// cannot read customer tables, insert orders, or mutate event payloads.
export async function pendingOutbox(ctx: TenantContext) {
  const service = await serviceContext(ctx);
  return forTenant(service, async (db, org) => {
    await db.query('SET LOCAL ROLE learn_mcp_step_18_outbox');
    return (await db.query<{event_id:string;user_id:string;request_id:string}>(
      'SELECT event_id,user_id,request_id FROM sales.event_outbox WHERE org_id=$1 AND published_at IS NULL AND refused_reason IS NULL ORDER BY position LIMIT 50', [org])).rows;
  });
}
export async function markOutbox(ctx: TenantContext, eventId: string, refused = false) {
  const service = await serviceContext(ctx);
  return forTenant(service, async (db, org) => {
    await db.query('SET LOCAL ROLE learn_mcp_step_18_outbox');
    await db.query(`UPDATE sales.event_outbox SET published_at=coalesce(published_at,now()),attempts=attempts+1,
      refused_reason=CASE WHEN $3 THEN 'Producer access revoked before dispatch.' ELSE refused_reason END
      WHERE org_id=$1 AND event_id=$2`, [org,eventId,refused]);
  }, 'write');
}
