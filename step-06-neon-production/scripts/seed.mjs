import {
  businessTables, databaseUrl, loadDatabaseArgs, ownerRole, setTenant, setupError, transaction, withClient, withErrorReporting,
} from "./database.mjs";

await withErrorReporting(async () => {
  const args = loadDatabaseArgs(process.argv.slice(2));
  const [orgId] = args;
  if (args.length !== 1 || !/^[\w-]{1,128}$/.test(orgId ?? "") || orgId === "demo") {
    throw setupError("Usage: npm run seed -- --env-file .env.neon-dev <Step 06 company ID>");
  }
  await withClient(databaseUrl(), (client) => transaction(client, async () => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await client.query(`SET LOCAL ROLE ${ownerRole}`);
    await setTenant(client, "demo");
    const copies = [];
    for (const table of businessTables) {
      // Table identifiers are from the fixed list above. Copy rows within the transaction.
      const { rows: [copy] } = await client.query(
        `SELECT jsonb_agg(to_jsonb(t) || jsonb_build_object('org_id', $2::text)) AS data
         FROM ${table} t WHERE org_id = $1`,
        ["demo", orgId],
      );
      if (!copy.data) throw setupError("The demo data is missing. Apply migrations first.");
      copies.push(JSON.stringify(copy.data));
    }
    await setTenant(client, orgId);
    for (const [index, table] of businessTables.entries()) {
      await client.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [copies[index]]);
    }
  })).catch((error) => {
    if (error.code === "23505") throw setupError("The company already has overlapping sales data. Nothing was copied.");
    throw error;
  });
  console.log("Seeded the company’s flat and normalized sales.");
});
