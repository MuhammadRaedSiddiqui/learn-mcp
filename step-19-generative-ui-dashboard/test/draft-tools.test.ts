import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { approvedRequest as request, setupAuthFor, token } from './fixtures';
import { tenantContext, tenantObjectName, type TenantContext } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { saveOrder } from '../src/orders';
const orgId = 'draft-integration';
const input = { customerId: 901, orderedOn: '2026-12-10', items: [{ productId: 901, quantity: 1 }] };
beforeEach(async () => { await setupAuthFor([orgId, orgId + '-foreign']); });
async function call(name: string, args = {}, company = orgId) {
  const response = await request('tools/call', { name, arguments: args }, await token('user-a', company));
  return response.json<{ result: { isError?: boolean; structuredContent: Record<string, unknown>; content: { text: string }[] } }>();
}
it('builds across MCP requests, isolates tenants, submits and safely repeats submission', async () => {
  expect((await call('add_to_draft', input)).result.isError).not.toBe(true);
  await call('add_to_draft', input);
  const viewed = (await call('view_draft')).result.structuredContent;
  expect(viewed.draft).toMatchObject({ items: [{ productId: 901, quantity: 2 }] });
  expect((await call('view_draft', {}, orgId + '-foreign')).result.structuredContent.draft).toBeNull();
  const saved = (await call('submit_draft')).result;
  expect(saved.isError).not.toBe(true);
  expect((await call('submit_draft')).result.structuredContent).toEqual(saved.structuredContent);
  expect((await call('view_draft')).result.structuredContent.draft).toBeNull();
});
it('recovers a successful Neon commit when the completion RPC never arrived', async () => {
  const state = env.USER_STATE.getByName(tenantObjectName({ orgId, userId: 'user-a' }));
  await state.add(input); const { draft } = await state.begin();
  const ctx: TenantContext = { orgId, userId: 'user-a', requestId: crypto.randomUUID(), role: 'admin', tier: 'shared', binding: 'HYPERDRIVE' };
  const saved = await tenantContext.run(ctx, () => forTenant(ctx, (client, org) => saveOrder(client, org, input, { reserve: id => state.reserve(draft!.id, id) }), 'write'));
  const count = () => forTenant(ctx, async (client, org) => (await client.query('SELECT count(*)::integer AS n FROM sales.orders WHERE org_id = $1', [org])).rows[0].n);
  const before = await count();
  expect((await call('submit_draft')).result.structuredContent).toMatchObject(saved);
  expect(await count()).toBe(before);
});
it('rate limits every registered write tool before any external work, but allows reads', async () => {
  const state = env.USER_STATE.getByName(tenantObjectName({ orgId, userId: 'user-a' }));
  await Promise.all(Array.from({ length: 20 }, () => state.consumeWrite()));
  const writes: [string, Record<string, unknown>][] = [
    ['add_to_draft', input], ['clear_draft', {}], ['submit_draft', {}], ['create_order', input],
    ['update_company_settings', { currency: 'USD', fiscalYearStart: 1, salesThreshold: 0 }],
    ['update_company_playbook', { salesTargets: 'Target', productTerms: 'Terms', signOffSteps: 'Review' }],
    ['invite_member', { email: 'person@example.test' }], ['remove_member', { email: 'person@example.test' }],
    ['add_policy_document', { document: 'rate-test', title: 'Test', content: '1. Rule.' }],
  ];
  for (const [name, args] of writes) {
    const result = (await call(name, args)).result;
    expect(result.isError, name).toBe(true);
    expect(result.content[0].text, name).toMatch(/limit reached.*\d+ seconds.*Retrying sooner will not work/s);
  }
  expect((await call('view_draft')).result.isError).not.toBe(true);
  expect((await call('list_company_members')).result.isError).not.toBe(true);
  await runInDurableObject(state, async (_, ctx) => { await ctx.storage.put('rate', { start: Date.now() - 60_001, count: 20 }); });
  expect((await call('clear_draft')).result.isError).not.toBe(true);
});

it('retains an invalid draft after a rolled-back save and lets the user clear it', async () => {
  await call('add_to_draft', { ...input, customerId: 999999 });
  expect((await call('submit_draft')).result.isError).toBe(true);
  expect((await call('view_draft')).result.structuredContent.draft).toMatchObject({ customerId: 999999, submitting: false });
  expect((await call('clear_draft')).result.isError).not.toBe(true);
  expect((await call('view_draft')).result.structuredContent.draft).toBeNull();
});
