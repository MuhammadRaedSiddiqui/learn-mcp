import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { approvedRequest as request, setupAuthFor, token } from './fixtures';
import { resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { embed } from '../src/embeddings';
import { policySearchSql, replaceDocument, vectorLiteral } from '../src/retrieval-queries';

const a = 'tenancy-shared', b = 'tenancy-enterprise';
const doc = { document: 'admin-policy', title: 'Admin policy', content: '1. Returns allowed within thirty days.\n2. Bring proof of purchase.' };
type Rpc = { error?: { message: string }; result?: { isError?: boolean; content?: { text: string }[]; structuredContent?: Record<string, unknown> } };
beforeEach(async () => {
  await setupAuthFor([a, b]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier = 'enterprise', database_binding = 'HYPERDRIVE_ENTERPRISE' WHERE org_id = ?").bind(b).run();
});
async function call(name: string, args: Record<string, unknown>, org = a, user = 'user-a') {
  const response = await request('tools/call', { name, arguments: args }, await token(user, org));
  expect(response.status).toBe(200);
  return response.json<Rpc>();
}
function output(rpc: Rpc) {
  expect(rpc.error, JSON.stringify(rpc)).toBeUndefined();
  expect(rpc.result?.isError, JSON.stringify(rpc)).not.toBe(true);
  expect(rpc.result?.structuredContent).toBeDefined();
  return rpc.result!.structuredContent!;
}
function rejected(rpc: Rpc, message?: RegExp) {
  expect(Boolean(rpc.error || rpc.result?.isError), JSON.stringify(rpc)).toBe(true);
  if (message) expect(rpc.error?.message ?? rpc.result?.content?.[0]?.text).toMatch(message);
}

it('returns only the signed-in company policy and products, including the dedicated tier', async () => {
  for (const [org, percent, product] of [[a, '10', 701], [b, '5', 801]] as const) {
    const result = output(await call('search_sales_policy', { question: 'discount approval' }, org));
    expect(result.abstained).toBe(false);
    expect(result.passages).toEqual([expect.objectContaining({ document: 'discounts', line: 1, content: `Discount approval ${percent} percent.` })]);
    expect(JSON.stringify(result)).not.toContain('FOREIGN');
    const found = output(await call('find_products', { question: 'vaccines cold delivery' }, org));
    expect(found.products).toEqual([expect.objectContaining({ productId: product })]);
    expect(JSON.stringify(found)).not.toContain('FOREIGN');
  }
});

it('abstains on an off-topic question with no passages and explicit guidance', async () => {
  for (const org of [a, b]) {
    const result = output(await call('search_sales_policy', { question: 'galaxy nebula astronomy' }, org));
    expect(result).toMatchObject({ passages: [], abstained: true });
    expect(result.message).toMatch(/policies do not cover/i);
  }
});

it('enforces RLS for unfiltered vector searches and foreign writes in BOTH databases', async () => {
  const [vector] = await embed({ EMBEDDER: 'test' }, ['discount approval']);
  for (const org of [a, b]) {
    const ctx = (await resolveTenant(env.AUTH_DB, 'user-a', org))!;
    await forTenant(ctx, async client => {
      const { rows } = await client.query('SELECT org_id FROM sales.policy_passages ORDER BY embedding <=> $1::vector LIMIT 3', [vectorLiteral(vector)]);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every(row => row.org_id === org)).toBe(true);
      const { rows: [role] } = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
      const { rows: policies } = await client.query(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        pg_get_expr(p.polqual, p.polrelid) AS using_policy, pg_get_expr(p.polwithcheck, p.polrelid) AS check_policy
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_policy p ON p.polrelid = c.oid
        WHERE n.nspname = 'sales' AND c.relname IN ('policy_documents', 'policy_passages')`);
      expect(policies).toHaveLength(2);
      for (const policy of policies) {
        expect(policy.relrowsecurity && policy.relforcerowsecurity).toBe(true);
        expect(policy.using_policy).toContain('app.tenant_id');
        expect(policy.check_policy).toBe(policy.using_policy);
      }
    });
    await expect(forTenant(ctx, async client => {
      await client.query(`INSERT INTO sales.policy_documents (org_id, document_id, title, embedding_model)
        VALUES ($1, 'forged', 'Foreign', 'test-v1')`, [org === a ? b : a]);
    }, 'write')).rejects.toMatchObject({ code: '42501' });
    // After a completed tenant transaction, no identity should remain set.
    await forTenant(ctx, async client => {
      await client.query("SELECT set_config('app.tenant_id', '', true)");
      expect((await client.query('SELECT * FROM sales.policy_passages')).rows).toEqual([]);
      expect((await client.query('SELECT * FROM sales.policy_documents')).rows).toEqual([]);
    });
  }
});

it('refuses member writes and a demoted admin using an already issued token', async () => {
  for (const org of [a, b]) {
    rejected(await call('add_policy_document', doc, org, 'user-b'), /403 Forbidden/);
    const bearer = await token('user-a', org);
    await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ? AND userId = 'user-a'").bind(org).run();
    const response = await request('tools/call', { name: 'add_policy_document', arguments: doc }, bearer);
    rejected(await response.json<Rpc>(), /403 Forbidden/);
  }
});

it('replaces document versions atomically, preserves citation lines and rolls back failures', async () => {
  for (const org of [a, b]) {
    expect(output(await call('add_policy_document', doc, org))).toEqual({ document: doc.document, passages: 2 });
    expect(output(await call('add_policy_document', { ...doc, content: '7. Returns require proof.' }, org)).passages).toBe(1);
    const ctx = (await resolveTenant(env.AUTH_DB, 'user-a', org))!;
    const read = () => forTenant(ctx, async (client, orgId) => (await client.query(
      'SELECT line, content FROM sales.policy_passages WHERE org_id = $1 AND document_id = $2', [orgId, doc.document])).rows);
    expect(await read()).toEqual([{ line: 7, content: 'Returns require proof.' }]);
    const vectors = await embed({ EMBEDDER: 'test' }, ['A rule', 'Another rule']);
    await expect(forTenant(ctx, (client, orgId) => replaceDocument(client, orgId, doc.document, 'Broken replacement',
      [{ line: 1, content: 'A rule' }, { line: 1, content: 'Another rule' }], vectors, 'test-v1'), 'write')).rejects.toMatchObject({ code: '23505' });
    expect(await read()).toEqual([{ line: 7, content: 'Returns require proof.' }]);
  }
});

it('rejects tenant input and oversized or malformed policy documents clearly', async () => {
  rejected(await call('search_sales_policy', { question: 'discount', orgId: b }));
  rejected(await call('find_products', { question: 'vaccines', org_id: b }));
  rejected(await call('add_policy_document', { ...doc, content: '1. ' + 'x'.repeat(2001) }), /too large/i);
  rejected(await call('add_policy_document', { ...doc, content: 'x'.repeat(32001) }), /32000|32,000|too (?:big|large)/i);
  rejected(await call('add_policy_document', { ...doc, content: 'Rule without a number' }), /numbered rule/i);
});

it('never compares stored real-model embeddings with test vectors', async () => {
  const ctx = (await resolveTenant(env.AUTH_DB, 'user-a', a))!;
  const [vector] = await embed({ EMBEDDER: 'test' }, ['discount approval']);
  await forTenant(ctx, async (client, orgId) => {
    const { rows } = await client.query(policySearchSql, [orgId, vectorLiteral(vector), '@cf/baai/bge-m3']);
    expect(rows).toEqual([]);
  });
});

it('returns at most three matching passages with usable document and line citations', async () => {
  const content = [1, 2, 3, 4].map(line => `${line}. shipment signature proof`).join('\n');
  output(await call('add_policy_document', { document: 'shipping', title: 'Shipping', content }));
  const found = output(await call('search_sales_policy', { question: 'shipment signature proof' }));
  expect(found.abstained).toBe(false);
  expect(found.passages).toHaveLength(3);
  for (const row of found.passages as { document: string; line: number; similarity: number }[]) {
    expect(row.document).toBe('shipping');
    expect([1, 2, 3, 4]).toContain(row.line);
    expect(row.similarity).toBeGreaterThan(0.99);
  }
});
