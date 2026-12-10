import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { migrationStatements } from './migration-diagnostics.mjs';
import { applyMigrations, connectorRole, ownerRole, setTenant } from './database.mjs';

// Reconstruct a Step 07 branch from the preserved historical files, including
// its old owner, connector and checksum ledger, then test the real upgrade.
export async function checkMigrationUpgrade() {
  const db = await PGlite.create({ extensions: { vector }, onStderr: () => true });
  const query = (sql, params) => db.query(sql, params);
  async function runFile(sql) {
    for (const statement of migrationStatements(sql)) await query(statement.text);
  }
  const previous = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  try {
    await query('BEGIN');
    await runFile((await readFile(new URL('../db/migrate-roles.sql', import.meta.url), 'utf8')).replaceAll('step_11', 'step_07'));
    await query('COMMIT');
    await runFile((await readFile(new URL('../db/bootstrap-owner.sql', import.meta.url), 'utf8')).replaceAll('step_11', 'step_07'));
    await query('SET ROLE learn_mcp_step_07_owner');
    await query('BEGIN');
    await setTenant({ query }, 'demo');
    const directory = new URL('../db/migrations/', import.meta.url);
    for (const filename of (await readdir(directory)).filter(f => /^00[1-7]_/.test(f)).sort()) {
      const sql = await readFile(new URL(filename, directory), 'utf8');
      await runFile(sql.replaceAll('learn_mcp_step_06_connector', 'learn_mcp_step_07_connector'));
      await query('INSERT INTO public.schema_migrations (filename, checksum) VALUES ($1, $2)',
        [filename, createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex')]);
    }
    // A second existing tenant must get descriptions despite forced RLS.
    await setTenant({ query }, 'existing-company');
    await query("INSERT INTO sales.categories VALUES ('existing-company', 1, 'Equipment')");
    await query("INSERT INTO sales.products VALUES ('existing-company', 1, 'Barcode Scanner', 1, 20)");
    await query("INSERT INTO sales.company_settings VALUES ('existing-company', 'USD', 1, 20)");
    await query('COMMIT');
    await query('RESET ROLE');
    const pending = (await readdir(directory)).filter(file => /^\d{3}_.*\.sql$/.test(file) && file >= '008_').sort();
    assert.deepEqual(await applyMigrations({ query }), pending);
    assert.deepEqual(await applyMigrations({ query }), []);
    const { rows: [settings] } = await query("SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = 'sales.company_settings'::regclass");
    assert.equal(settings.owner, ownerRole);
    const { rows: [old] } = await query("SELECT has_schema_privilege('learn_mcp_step_07_connector', 'sales', 'USAGE') AS allowed");
    assert.equal(old.allowed, false);
    await query(`SET ROLE ${connectorRole}`);
    await query('BEGIN');
    await setTenant({ query }, 'existing-company');
    const { rows: [product] } = await query('SELECT description FROM sales.products');
    assert.match(product.description, /reading product barcodes/);
    assert.equal((await query('SELECT * FROM sales.company_settings')).rows.length, 1);
    await query('ROLLBACK');
    assert.equal((await query('SELECT * FROM sales.products')).rows.length, 0);
    console.log('Step 07 branch upgrade PASS: historical checksums, inherited table ownership, all-tenant descriptions and Step 11-only connector access.');
  } finally {
    if (previous === undefined) delete process.env.NEON_CONNECTOR_PASSWORD;
    else process.env.NEON_CONNECTOR_PASSWORD = previous;
    await db.close();
  }
}
