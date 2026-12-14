import { Client } from "pg";
import { env } from "cloudflare:workers";
import { tenantKey, type TenantContext } from "./tenant";

function connectionFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/timeout|timed out/i.test(message)) return "timeout";
  if (/endpoint ID is not specified|server name indication/i.test(message)) return "neon endpoint routing";
  if (/certificate|\bTLS\b|\bSSL\b|handshake/i.test(message)) return "TLS negotiation";
  if (/authentication|password/i.test(message)) return "database authentication";
  if (/\bDNS\b|resolve host|host not found/i.test(message)) return "DNS lookup";
  if (/terminated|closed|reset|refused|\bEOF\b/i.test(message)) return "socket closed or refused";
  return "unclassified";
}

export async function forTenant<T>(
  ctx: TenantContext,
  run: (client: Client, orgId: string) => Promise<T>,
  mode: "read" | "write" = "read",
): Promise<T> {
  let phase = "configuration";
  let client: Client | undefined;
  const logContext = { tenant: tenantKey(ctx), userId: ctx.userId, requestId: ctx.requestId, binding: ctx.binding };
  try {
    const connectionString = env[ctx.binding].connectionString;
    if (!connectionString || !ctx.orgId) throw new Error("Missing sales database or tenant.");
    client = new Client({ connectionString, connectionTimeoutMillis: 8_000 });
    client.on("error", () => console.error("The sales database connection was interrupted.", logContext));
    phase = "connect";
    await client.connect();
    phase = "begin";
    await client.query(mode === "write" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
      phase = "query or output validation";
      const result = await run(client, ctx.orgId);
      const { rows: [route] } = await client.query<{ database: string }>("SELECT current_database() AS database");
      phase = "commit";
      await client.query("COMMIT");
      console.info("Tenant database transaction", { ...logContext, database: route.database });
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    const safeCode = typeof code === "string" && (/^[A-Z0-9]{5}$/.test(code) ||
      ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','ENOTFOUND','EAI_AGAIN'].includes(code)) ? code : undefined;
    // Classify the driver error without logging messages, connection strings or hostnames.
    const reason = phase === "connect" ? connectionFailure(error) : undefined;
    console.error("Sales database request failed", { ...logContext, phase, code: safeCode, reason });
    throw error;
  } finally {
    await client?.end().catch(() => console.error("Sales database connection cleanup failed.", logContext));
  }
}
