import { expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { companyClaim, userClaim } from '../src/auth';
import { MCP_SCOPES } from '../src/permissions';

// Real local signup, independent sign-in, organization selection, consent and
// PKCE exchange. Credentials/tokens are disposable, in memory, and never logged.
export async function signedInIdentity(email: string, company: string, ip: string) {
  const origin = 'http://localhost:8787';
  const password = 'disposable-local-password-2026';
  const send = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('CF-Connecting-IP', ip);
    return exports.default.fetch(new Request(origin + path, { ...init, headers, redirect: 'manual' }));
  };
  const post = (path: string, body: object, cookie?: string) => send(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  });
  const signup = await post('/api/auth/sign-up/email', { name: 'Local test user', email, password });
  expect(signup.status).toBe(200);
  const { user } = await signup.json<{ user: { id: string } }>();
  await env.AUTH_DB.prepare('INSERT INTO member(id,"userId","organizationId",role,"createdAt") VALUES (?,?,?,?,?)')
    .bind(crypto.randomUUID(), user.id, company, 'admin', Date.now()).run();
  const signin = await post('/api/auth/sign-in/email', { email, password });
  expect(signin.status).toBe(200);
  const cookie = signin.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
  expect(cookie.includes('session_token')).toBe(true);
  expect((await post('/api/auth/organization/set-active', { organizationId: company }, cookie)).status).toBe(200);
  const registration = await post('/api/auth/oauth2/register', {
    client_name: 'Local integration test', redirect_uris: ['http://localhost:6274/oauth/callback'],
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'],
  });
  expect(registration.status).toBeLessThan(300);
  const client = await registration.json<{ client_id: string }>();
  const verifier = 'disposable-pkce-verifier-for-local-integration-tests-1234567890';
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const state = crypto.randomUUID();
  const query = new URLSearchParams({ client_id: client.client_id, response_type: 'code', redirect_uri: 'http://localhost:6274/oauth/callback', resource: origin + '/mcp', scope: MCP_SCOPES.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256' });
  const authorize = await send('/api/auth/oauth2/authorize?' + query, { headers: { Cookie: cookie } });
  expect(authorize.status).toBe(302);
  let location = new URL(authorize.headers.get('Location')!, origin);
  if (location.pathname === '/select-company') {
    const names = new Set(location.searchParams.getAll('ba_param'));
    const signed = new URLSearchParams();
    for (const [key, value] of location.searchParams) if (key === 'sig' || key === 'ba_param' || names.has(key)) signed.append(key, value);
    const oauth_query = signed.toString();
    expect((await post('/api/auth/organization/set-active', { organizationId: company, oauth_query }, cookie)).status).toBe(200);
    const continued = await post('/api/auth/oauth2/continue', { postLogin: true, oauth_query }, cookie);
    expect(continued.status).toBe(200);
    const navigation = await continued.json<{ redirect: boolean; url: string }>();
    expect(navigation.redirect).toBe(true);
    location = new URL(navigation.url, origin);
  }
  expect(location.pathname).toBe('/consent');
  const consent = await post('/api/auth/oauth2/consent', { accept: true, oauth_query: location.search.slice(1) }, cookie);
  expect(consent.status).toBe(200);
  const callback = new URL((await consent.json<{ url: string }>()).url);
  expect(callback.searchParams.get('state')).toBe(state);
  const exchange = await send('/api/auth/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.client_id, grant_type: 'authorization_code', code: callback.searchParams.get('code')!, code_verifier: verifier, redirect_uri: 'http://localhost:6274/oauth/callback', resource: origin + '/mcp' }) });
  expect(exchange.status).toBe(200);
  const { access_token: bearer } = await exchange.json<{ access_token: string }>();
  // Assert booleans so an assertion failure cannot dump the token or claims.
  const claims = JSON.parse(atob(bearer.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  expect(claims[companyClaim] === company && claims[userClaim] === user.id).toBe(true);
  return { userId: user.id, company, bearer, cookie, send };
}
