import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { applyMigrations, ownerRole, connectorRole, setTenant, transaction } from './database.mjs';
import { embed, TEST_MODEL } from '../src/embeddings.ts';
import { splitRules } from '../src/policy.ts';
import { replaceDocument } from '../src/retrieval-queries.ts';

export async function testEnvironment() {
  process.env.STEP14_LOCAL_DISPOSABLE = 'true';
  const databases = {};
  const previous = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  try {
    for (const company of ['shared', 'enterprise']) {
      const db = await PGlite.create({ extensions: { vector }, onStderr: () => true });
      databases[company] = db;
      const client = { query: (sql, params) => db.query(sql, params) };
      await applyMigrations(client);
      await client.query(`SET ROLE ${ownerRole}`);
      await transaction(client, async () => {
        for (const tenant of [company, 'foreign-sentinel']) {
          await setTenant(client, tenant);
          for (const document of ['discounts', 'returns', 'credit']) {
            const text = await readFile(new URL(`../policies/${company}/${document}.txt`, import.meta.url), 'utf8');
            const passages = splitRules(text);
            const vectors = await embed({ EMBEDDER: 'test' }, passages.map(row => row.content));
            await replaceDocument(client, tenant, document, `${document} policy`, passages, vectors, TEST_MODEL);
          }
        }
      });
      await client.query('RESET ROLE');
      await client.query(`SET SESSION AUTHORIZATION ${connectorRole}`);
    }
  } catch (error) {
    for (const db of Object.values(databases)) await db.close();
    throw error;
  } finally {
    if (previous === undefined) delete process.env.NEON_CONNECTOR_PASSWORD;
    else process.env.NEON_CONNECTOR_PASSWORD = previous;
  }
  return {
    vectors: texts => embed({ EMBEDDER: 'test' }, texts),
    read: (company, callback) => {
      const client = { query: (sql, params) => databases[company].query(sql, params) };
      return transaction(client, async () => {
        await client.query('SET TRANSACTION READ ONLY');
        await setTenant(client, company);
        return callback(client, company);
      });
    },
    close: async () => { for (const db of Object.values(databases)) await db.close(); },
  };
}
