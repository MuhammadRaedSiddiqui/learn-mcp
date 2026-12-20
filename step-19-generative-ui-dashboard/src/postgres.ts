import { Client } from "pg";
import { env } from "cloudflare:workers";
import { type TenantContext } from "./tenant";
import { observeOperation, diagnostic, noteError } from './observability';

async function transactionForTenant<T>(
  ctx: TenantContext,
  run: (client: Client, orgId: string) => Promise<T>,
  mode: "read" | "write" = "read",
): Promise<T> {
  let client: Client | undefined;
  let closing=false;
  try {
    const connectionString = env[ctx.binding].connectionString;
    if (!connectionString || !ctx.orgId) throw new Error("Missing sales database or tenant.");
    client = new Client({ connectionString, connectionTimeoutMillis: 8_000 });
    client.on("error", () => {if(!closing)diagnostic('database.connection','DatabaseError',ctx);});
    await client.connect();
    await client.query(mode === "write" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
      // Transaction-local, non-secret correlation for pg_stat_activity/server logs.
      await client.query("SELECT set_config('application_name', $1, true)", ['step19:'+ctx.requestId]);
      const result = await run(client, ctx.orgId);
      await client.query<{ database: string }>("SELECT current_database() AS database");
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } catch (error) {
    noteError(error);
    throw error;
  } finally {
    closing=true;
    await client?.end().catch(() => diagnostic('database.cleanup','DatabaseError',ctx));
  }
}

export async function forTenant<T>(ctx:TenantContext,run:(client:Client,orgId:string)=>Promise<T>,mode:'read'|'write'='read'):Promise<T>{
  return observeOperation('db.transaction',ctx,()=>transactionForTenant(ctx,run,mode));
}
