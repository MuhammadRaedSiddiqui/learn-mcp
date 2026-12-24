import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { resolveTenant, tenantObjectName } from '../src/tenant';
import { setupAuth, request, token } from './fixtures';

beforeEach(setupAuth);

it.each(['adjust_stock', 'create_purchase_order', 'cancel_purchase_order'])('blocks staff from %s even with all scopes', async name => {
  const result = await request('tools/call', { name, arguments: {} }, await token('user-b'));
  expect(result.status).toBe(403);
  expect(await result.text()).toContain('Manager access required');
});

it.each(['save_draft_line', 'receive_purchase_order', 'adjust_stock'])('rejects read-only grants for %s', async name => {
  const bearer = await token('user-a', 'company-1', { scope: 'mcp:tools inventory:read' });
  const result = await request('tools/call', { name, arguments: {} }, bearer);
  expect(result.status).toBe(403);
  expect(result.headers.get('WWW-Authenticate')).toContain('insufficient_scope');
});

it('refuses a valid signature without a matching membership', async () => {
  expect((await request('tools/list', {}, await token('user-a','other'))).status).toBe(403);
});

it('resolves roles independently for the same user in two companies', async () => {
  await env.AUTH_DB.prepare("UPDATE member SET role='staff' WHERE organizationId=?").bind('company-2').run();
  expect((await resolveTenant(env.AUTH_DB, 'user-a','company-1'))?.role).toBe('manager');
  expect((await resolveTenant(env.AUTH_DB, 'user-a','company-2'))?.role).toBe('staff');
});

it('keeps user state distinct across company and user boundaries', () => {
  const keys = ['a','b'].flatMap(orgId => ['one','two'].map(userId => tenantObjectName({orgId,userId})));
  expect(new Set(keys).size).toBe(4);
});
