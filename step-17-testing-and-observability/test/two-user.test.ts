import { beforeAll, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { setupAuthFor, approvedRequest as request } from './fixtures';
import { signedInIdentity } from './oauth-identity';

let a: Awaited<ReturnType<typeof signedInIdentity>>, b: typeof a;
beforeAll(async () => {
  await setupAuthFor(['tenancy-shared', 'tenancy-enterprise']);
  await env.AUTH_DB.exec('DELETE FROM jwks;');
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id='tenancy-enterprise'").run();
  a = await signedInIdentity('independent-a@example.test', 'tenancy-shared', '198.51.100.61');
  b = await signedInIdentity('independent-b@example.test', 'tenancy-enterprise', '198.51.100.62');
  expect(a.userId === b.userId).toBe(false);
});

async function tool(identity: typeof a, name: string, args: object = {}) {
  const response = await request('tools/call', { name, arguments: args }, identity.bearer);
  expect(response.status).toBe(200);
  const rpc = await response.json<{ error?: unknown; result: { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } }>();
  expect(rpc.error).toBeUndefined();
  return rpc.result;
}

it('gives independently authenticated users their own data and refuses foreign records in both directions', async () => {
  for (const [own, foreign, id, foreignId, label, forbidden] of [
    [a, b, 701, 801, 'Shared register', 'Dedicated register'],
    [b, a, 801, 701, 'Dedicated register', 'Shared register'],
  ] as const) {
    const order = await tool(own, 'get_order', { orderId: id });
    expect(order.isError).not.toBe(true);
    expect(order.structuredContent).toMatchObject({ orderId: id, customer: label });
    const listed = await tool(own, 'list_orders', { limit: 25 });
    expect(listed.isError).not.toBe(true);
    expect(JSON.stringify(listed)).toContain(label);
    expect(JSON.stringify(listed)).not.toContain(forbidden);
    expect((await tool(own, 'get_order', { orderId: foreignId })).isError).toBe(true);
    const companies = await tool(own, 'list_my_companies');
    expect(JSON.stringify(companies)).toContain(own.company);
    expect(JSON.stringify(companies)).not.toContain(foreign.company);
    const switchCompany = await own.send('/api/auth/organization/set-active', { method: 'POST', headers: { Cookie: own.cookie, 'Content-Type': 'application/json', Origin: 'http://localhost:8787' }, body: JSON.stringify({ organizationId: foreign.company }) });
    expect(switchCompany.ok).toBe(false);
  }
});

it('keeps each signed-in user draft private and refuses foreign-product writes', async () => {
  for (const [own, id, foreignId] of [[a, 701, 801], [b, 801, 701]] as const) {
    const created = await tool(own, 'add_to_draft', { customerId: id, orderedOn: '2026-12-14', items: [{ productId: id, quantity: 2 }] });
    expect(created.isError).not.toBe(true);
    expect((await tool(own, 'view_draft')).structuredContent).toMatchObject({ draft: { customerId: id, items: [{ productId: id, quantity: 2 }] } });
    const before = (await tool(own, 'list_orders')).structuredContent;
    expect((await tool(own, 'create_order', { customerId: id, orderedOn: '2026-12-14', items: [{ productId: foreignId, quantity: 1 }] })).isError).toBe(true);
    expect((await tool(own, 'list_orders')).structuredContent).toEqual(before);
  }
  const draftA = (await tool(a, 'view_draft')).structuredContent?.draft as { id: string; customerId: number };
  const draftB = (await tool(b, 'view_draft')).structuredContent?.draft as { id: string; customerId: number };
  expect(draftA.id).not.toBe(draftB.id);
  expect(draftA.customerId).toBe(701);
  expect(draftB.customerId).toBe(801);
});
