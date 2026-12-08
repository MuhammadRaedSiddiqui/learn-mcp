import { Client } from "pg";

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

export async function readOnly<T>(connectionString: string, run: (client: Client) => Promise<T>): Promise<T> {
  let phase = "configuration";
  let client: Client | undefined;
  try {
    if (!connectionString) throw new Error("DATABASE_URL is missing.");
    client = new Client({ connectionString, connectionTimeoutMillis: 8_000 });
    client.on("error", () => console.error("The sales database connection was interrupted."));
    phase = "connect";
    await client.connect();
    phase = "begin";
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      await client.query("SET LOCAL statement_timeout = '5s'");
      phase = "query or output validation";
      const result = await run(client);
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
