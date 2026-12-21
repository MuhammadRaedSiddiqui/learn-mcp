// The migration files use ordinary SQL strings, comments and dollar-quoted
// blocks. Semicolons inside those tokens belong to the enclosing statement.
export function* migrationStatements(sql) {
  const tokens = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|(\$(?:[a-z_]\w*)?\$)[\s\S]*?\1|;/gi;
  let start = 0;
  for (const token of sql.matchAll(tokens)) {
    if (token[0] !== ";") continue;
    yield* statement(sql, start, token.index + 1);
    start = token.index + 1;
  }
  yield* statement(sql, start, sql.length);
}

function* statement(sql, start, end) {
  const source = sql.slice(start, end);
  const leading = source.match(/^(?:\s+|--[^\n]*|\/\*[\s\S]*?\*\/)*/)[0].length;
  const text = source.slice(leading).trimEnd();
  if (!text) return;
  const line = sql.slice(0, start + leading).split("\n").length;
  yield { text, line };
}

export class MigrationQueryError extends Error {
  constructor(location, cause, dataStatement, roleStatements) {
    super(location, { cause });
    this.dataStatement = dataStatement;
    this.roleStatements = [...roleStatements];
  }
}

export function sanitize(value, extraSecrets = []) {
  if (typeof value !== "string" || !value) return "(not supplied)";
  let text = value;
  const secrets = new Set([...extraSecrets].filter(secret => typeof secret === "string" && secret));
  const connectorPassword = process.env.NEON_CONNECTOR_PASSWORD;
  if (connectorPassword) secrets.add(connectorPassword);
  for (const ownerUrl of [process.env.NEON_OWNER_URL, process.env.NEON_OWNER_URL_ENTERPRISE]) {
    if (!ownerUrl) continue;
    secrets.add(ownerUrl);
    try {
      const url = new URL(ownerUrl);
      secrets.add(url.toString());
      const { password } = url;
      if (password) {
        secrets.add(password);
        secrets.add(decodeURIComponent(password));
      }
    } catch { /* A malformed URL is handled by the connection setup. */ }
  }
  const encodings = [...secrets].flatMap((secret) => [
    secret,
    encodeURIComponent(secret),
    secret.replaceAll("'", "''"),
    secret.replaceAll("\\", "\\\\").replaceAll("'", "''"),
    JSON.stringify(secret).slice(1, -1),
  ]);
  for (const secret of encodings.sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(secret, "[redacted]");
  }
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[connection string removed]")
    .replace(/SCRAM-SHA-256\$[^\s"'<>]+|\bmd5[a-f0-9]{32}\b/gi, "[verifier removed]")
    .replace(/'[^']*'|"[^"]*"/g, "[quoted value removed]")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .trim()
    .slice(0, 500);
}

export function reportMigrationError(error) {
  const { cause } = error;
  const code = typeof cause?.code === "string" && /^[A-Z0-9]{5}$/.test(cause.code) ? cause.code : undefined;
  const omitRows = (value) => typeof value === "string" &&
    /(?:failing row|\b(?:key|row|record|tuple)\s*\(|\b(?:row|record|tuple)\s*(?:contains|values?\s*[:=])|\bparameters?:)/i.test(value);
  // SQL data errors and errors from data-changing statements can include raw
  // values outside quoted literals. Suppress those fields in their entirety.
  const dataError = error.dataStatement || /^(21|22|23|27)/.test(code ?? "");
  const contextLine = cause?.where?.match?.(/PL\/pgSQL function inline_code_block line (\d+) at/);
  const location = contextLine ? `${error.message} (DO block line ${contextLine[1]})` : error.message;
  console.error(`Migration failed at ${location}${code ? ` (SQLSTATE ${code})` : ""}.`);
  for (const [label, value] of [["Message", cause?.message], ["Detail", cause?.detail]]) {
    const safe = !value ? "(not supplied)" : /\bALTER\s+ROLE\b[^\n]*\bPASSWORD\b/i.test(value)
      ? "[omitted because this field contains the password statement]"
      : dataError || omitRows(value)
      ? "[omitted because this field may contain row data]"
      : sanitize(value);
    console.error(`${label}: ${safe}`);
  }
  console.error(`Role statements sent (names only): ${error.roleStatements.join(", ") || "none"}.`);
}
