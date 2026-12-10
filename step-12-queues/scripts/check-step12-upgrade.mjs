import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { migrationStatements } from './migration-diagnostics.mjs';
import { applyMigrations as previousMigrations } from '../../step-11-durable-objects/scripts/database.mjs';

// Read-only reuse of Step 11's migrator builds a disposable branch ancestor.
// No credentials, env files, remote databases or earlier files are touched.
export async function checkStep12Upgrade() {
  const initial = await PGlite.create();
  await initial.query('CREATE DATABASE neondb');
  const data = await initial.dumpDataDir();
  await initial.close();
  const db = await PGlite.create({ database: 'neondb', loadDataDir: data, extensions: { vector }, onStderr: () => true });
  const query = (sql, values) => db.query(sql, values);
  const previous = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  try {
    await previousMigrations({ query });
    await query('CREATE ROLE learn_mcp_step_12_connector LOGIN NOINHERIT NOBYPASSRLS');
    const sql = await readFile(new URL('../db/step12-upgrade.sql', import.meta.url), 'utf8');
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const statement of migrationStatements(sql)) await query(statement.text);
    }
    const { rows: [row] } = await query("SELECT count(*)::integer AS n FROM public.schema_migrations");
    assert.equal(row.n, 14);
    await query('SET ROLE learn_mcp_step_12_connector');
    await query('BEGIN');
    await query("SELECT set_config('app.tenant_id','step12-upgrade-check',true)");
    await query("INSERT INTO sales.imports (org_id,import_id,user_id,total_rows) VALUES ('step12-upgrade-check',$1,'user-a',1)", [randomUUID()]);
    await query('SELECT * FROM sales.company_playbook_settings');
    await query('SELECT * FROM sales.orders');
    await query('COMMIT');
    assert.equal((await query('SELECT * FROM sales.imports')).rows.length, 0);
    console.log('Step 11 → Step 12 upgrade PASS: exact inherited ledger, actual SQL bundle twice, new connector grants and forced RLS.');
  } finally {
    if (previous === undefined) delete process.env.NEON_CONNECTOR_PASSWORD;
    else process.env.NEON_CONNECTOR_PASSWORD = previous;
    await db.close();
  }
}
if (process.argv[1]?.endsWith('check-step12-upgrade.mjs')) {
  await checkStep12Upgrade().catch(error => { console.error('Offline Step 12 upgrade check:', error.message); process.exitCode = 1; });
}
