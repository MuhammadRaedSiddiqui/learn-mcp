import { Client } from 'pg';
import { env } from 'cloudflare:workers';
import { resolveTenant, tenant } from './tenant';

export class InventoryError extends Error {}
export type Query = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export async function transaction<T>(work: (query: Query) => Promise<T>, write = false) {
  const actor = tenant();
  const db = new Client({connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 8000});
  db.on('error', () => console.warn(JSON.stringify({event:'inventory.connection_error'})));
  try {
    await db.connect();
    await db.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='5s'");
    const {rows:[role]} = await db.query(
      "SELECT set_config('app.tenant_id',$1,true), current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user",
      [actor.orgId]);
    if (role?.name !== 'learn_mcp_step_21_connector' || role.rolsuper || role.rolbypassrls) {
      throw new InventoryError('Inventory connector permissions are invalid. Contact the operator.');
    }
    const query: Query = async (sql, params) => (await db.query(sql, params)).rows;
    const result = await work(query);
    if (write) {
      const live = await resolveTenant(env.AUTH_DB,actor.userId,actor.orgId);
      if (live?.role !== actor.role || (actor.tokenExpiresAt ?? 0) <= Date.now()/1000) {
        throw new InventoryError('Access changed. Reconnect and review the action again.');
      }
    }
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await db.end().catch(() => {});
  }
}
