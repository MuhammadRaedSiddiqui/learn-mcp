import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { applyMigrations } from '../scripts/database.mjs';

test('a cloned 023 ledger preserves checksums and retires both old roles', async () => {
  process.env.STEP20_LOCAL_DISPOSABLE = 'true';
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  const db = await PGlite.create({extensions:{vector},onStderr:()=>true});
  const query = (sql, args) => db.query(sql,args);
  try {
    await applyMigrations({query}, 23);
    // Reconstitute the prior role ownership and ledger in this disposable database.
    for (const role of ['connector','outbox','owner']) {
      await query('ALTER ROLE learn_mcp_step_20_'+role+' RENAME TO learn_mcp_step_19_'+role);
    }

    assert.deepEqual(await applyMigrations({query}),['024_step_20_connector.sql','025_billing.sql']);
    assert.deepEqual(await applyMigrations({query}),[]);
    for (const role of ['connector','outbox']) {
      const {rows:[row]} = await query("SELECT has_schema_privilege($1, 'sales', 'USAGE') AS allowed",['learn_mcp_step_19_'+role]);
      assert.equal(row.allowed,false);
    }
  } finally { await db.close(); }
});
