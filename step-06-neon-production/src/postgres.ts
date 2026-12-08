import { Client } from "pg";
import { env } from "cloudflare:workers";
import type { Identity } from "./identity";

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
  ctx: Pick<Identity, "orgId">,
  run: (client: Client, orgId: string) => Promise<T>,
  mode: "read" | "write" = "read",
): Promise<T> {
  let phase = "configuration";
  let client: Client | undefined;
  try {
    const connectionString = env.HYPERDRIVE.connectionString;
    if (!connectionString || !ctx.orgId) throw new Error("Missing sales database or tenant.");
    client = new Client({ connectionString, connectionTimeoutMillis: 8_000 });
    client.on("error", () => console.error("The sales database connection was interrupted."));
    phase = "connect";
    await client.connect();
    phase = "begin";
    await client.query(mode === "write" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
      phase = "query or output validation";
      const result = await run(client, ctx.orgId);
      phase = "commit";
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{3,32}$/.test(code) ? code : undefined;
    // Classify the driver error without logging messages, connection strings or hostnames.
    const reason = phase === "connect" ? connectionFailure(error) : undefined;
    console.error("Sales database request failed", { phase, code: safeCode, reason });
    throw error;
  } finally {
    await client?.end().catch(() => console.error("Sales database connection cleanup failed."));
  }
}
