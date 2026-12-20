import { beforeEach, expect, it } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { setupAuth, request, token } from './fixtures';
import { toolScopes, operationScope, validAccessClaims } from '../src/permissions';
import { userClaim } from '../src/auth';
import { adminAction } from '../src/company-tools';
import { resolveTenant, tenantContext } from '../src/tenant';

beforeEach(setupAuth);

it.each([
  ['missing expiry', { exp: undefined }],
  ['non-numeric expiry', { exp: '9999999999' }],
  ['multiple audiences', { aud: ['http://localhost:8787/mcp', 'https://outsider.test/mcp'] }],
  ['wrong subject', { sub: 'user-b' }],
  ['mismatched user claim', { [userClaim]: 'user-b' }],
] as const)('refuses a signed token with %s', async (_label, changes) => {
  const response = await request('tools/list', {}, await token('user-a', 'company-1', changes));
  expect(response.status).toBe(401);
  expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata');
});

it('returns a 403 insufficient-scope challenge when a valid signed token has no scope', async () => {
  const response = await request('tools/list', {}, await token('user-a', 'company-1', { scope: undefined }));
  expect(response.status).toBe(403);
  expect(response.headers.get('WWW-Authenticate')).toContain('insufficient_scope');
});

it('requires finite numeric expiry even for non-JSON claim values', () => {
  expect(validAccessClaims({ exp: Infinity }, 'http://localhost:8787', 'company-1', 'user-a')).toBe(false);
});

it('has an explicit least-scope rule for every registered tool and refuses broad-only grants', async () => {
  const discovery = await request('tools/list', {}, await token());
  const { result } = await discovery.json<{ result: { tools: { name: string }[] } }>();
  expect(result.tools.map(tool => tool.name).sort()).toEqual(Object.keys(toolScopes).sort());
  const broad = await token('user-a', 'company-1', { scope: 'mcp:tools' });
  for (const { name } of result.tools) {
    const response = await request('tools/call', { name, arguments: {} }, broad);
    expect(response.status, name).toBe(403);
    expect(response.headers.get('WWW-Authenticate')).toContain(`scope="mcp:tools ${toolScopes[name as keyof typeof toolScopes]}${name==="list_my_imports"?" sales:read":""}"`);
    expect(await response.text()).not.toContain(broad);
  }
});

it('allows a narrow company reader and refuses scope-prefix tricks', async () => {
  const bearer = await token('user-a', 'company-1', { scope: 'mcp:tools company:read company:admin-extra' });
  const allowed = await request('tools/call', { name: 'list_my_companies', arguments: {} }, bearer);
  expect(allowed.status).toBe(200);
  expect((await allowed.json<{ result: { isError?: boolean } }>()).result.isError).not.toBe(true);
  expect((await request('tools/call', { name: 'invite_member', arguments: { email: 'new@example.test' } }, bearer)).status).toBe(403);
  expect((await env.AUTH_DB.prepare('SELECT count(*) AS n FROM invitation').first<{ n: number }>())?.n).toBe(0);
});

it('does not let a scoped member bypass the database admin guard', async () => {
  const bearer = await token('user-b', 'company-1', { scope: 'mcp:tools company:admin' });
  const response = await request('tools/call', { name: 'invite_member', arguments: { email: 'new@example.test' } }, bearer);
  const { result } = await response.json<{ result: { isError?: boolean; content: { text: string }[] } }>();
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain('403 Forbidden');
  expect((await env.AUTH_DB.prepare('SELECT count(*) AS n FROM invitation').first<{ n: number }>())?.n).toBe(0);
});

it.each(['demoted', 'removed'])('rechecks the database even when a handler receives a stale admin context: %s', async change => {
  const stale = (await resolveTenant(env.AUTH_DB, 'user-a', 'company-1'))!;
  if (change === 'demoted') await env.AUTH_DB.prepare("UPDATE member SET role='member' WHERE userId='user-a' AND organizationId='company-1'").run();
  else await env.AUTH_DB.prepare("DELETE FROM member WHERE userId='user-a' AND organizationId='company-1'").run();
  let writes = 0;
  const result = await tenantContext.run(stale, () => adminAction(async () => { writes++; return { saved: true }; }, false));
  expect(result).toMatchObject({ isError: true });
  expect(writes).toBe(0);
});

it.each([
  ['tasks/get', 'reports:read'], ['tasks/update', 'reports:write'], ['tasks/cancel', 'reports:write'],
  ['events/list', 'events:read'], ['events/poll', 'events:read'], ['events/stream', 'events:read'],
  ['events/subscribe', 'events:manage'], ['events/unsubscribe', 'events:manage'],
  ['skills/list', 'policy:read'], ['skills/get', 'policy:read'], ['skills/read', 'policy:read'],
] as const)('requires scopes before the %s adapter runs', async (method, scope) => {
  expect(operationScope(method)).toBe(scope);
  const response = await request(method, {}, await token('user-a', 'company-1', { scope: 'mcp:tools' }));
  expect(response.status).toBe(403);
  expect(response.headers.get('WWW-Authenticate')).toContain(scope);
});

it('rejects batch arrays before any operation can bypass the scope gate', async () => {
  const response = await exports.default.fetch(new Request('http://localhost:8787/mcp', {
    method: 'POST', headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'invite_member', arguments: { email: 'new@example.test' } } }]),
  }));
  expect(response.status).toBe(400);
  expect((await env.AUTH_DB.prepare('SELECT count(*) AS n FROM invitation').first<{ n: number }>())?.n).toBe(0);
});
