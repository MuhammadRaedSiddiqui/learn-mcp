import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { TEST_BINDINGS } from './runtime-config.ts';

test('the Vite-built Worker loads all six widget resources over authenticated MCP', { timeout: 60000 }, async () => {
  const built = JSON.parse(await readFile('.cloudflare/output/v1/workers/default/worker.config.json', 'utf8'));
  assert.equal(Object.values(built.manifest.modules).filter(m => m.type === 'text').length, 6);
  const port = await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => error ? reject(error) : resolvePort(address.port));
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const bundleRoot = resolve('.cloudflare/output/v1/workers/default/bundle');
  const files = (await readdir(bundleRoot, { recursive: true })).filter(file => /\.(js|html)$/.test(file));
  const modules = ['index.js', ...files.filter(file => file !== 'index.js')].map(file => ({
    path: resolve(bundleRoot, file), type: file.endsWith('.html') ? 'Text' : 'ESModule',
  }));
  const runtime = new Miniflare(convertV4MiniflareOptions({ port, host: '127.0.0.1', workers: [{
    name: built.name, modules, modulesRoot: bundleRoot,
    // Latest date supported by the locked local workerd.
    compatibilityDate: '2026-12-15', compatibilityFlags: built.compatibilityFlags,
    bindings: { ...TEST_BINDINGS, BETTER_AUTH_URL: origin },
    d1Databases: ['AUTH_DB'], kvNamespaces: ['TENANT_KV'],
    durableObjects: { USER_STATE: { className: 'UserState', useSQLite: true }, COMPANY_EVENTS: { className: 'CompanyEvents', useSQLite: true } },
    queueProducers: { ORDER_IMPORTS: 'learn-mcp-step-20-order-imports', EVENTS: 'learn-mcp-step-20-events' },
    workflows: { SALES_REPORT: { name: 'learn-mcp-step-20-generate-sales-report', className: 'GenerateSalesReport' } },
  }] }));
  try {
    await runtime.ready;
    const db = await runtime.getD1Database('AUTH_DB');
    for (const file of ['0001_auth.sql','0002_rate_limit.sql','0003_tenants.sql']) await db.exec((await readFile('migrations/' + file, 'utf8')).replace(/\r?\n/g, ' '));
    const { publicKey, privateKey } = await generateKeyPair('EdDSA');
    const jwk = { ...await exportJWK(publicKey), alg: 'EdDSA' };
    await db.prepare('INSERT INTO jwks (id,"publicKey","privateKey","createdAt",alg,crv) VALUES (?,?,?,?,?,?)')
      .bind('built-test-key', JSON.stringify(jwk), 'unused-local-fixture', Date.now(), 'EdDSA', 'Ed25519').run();
    await db.prepare('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES (?,?,?,1,?,?)')
      .bind('built-user', 'Built fixture', 'built@example.test', Date.now(), Date.now()).run();
    await db.prepare('INSERT INTO organization(id,name,slug,"createdAt") VALUES (?,?,?,?)').bind('built-company','Built company','built-company',Date.now()).run();
    await db.prepare('INSERT INTO member(id,"organizationId","userId",role,"createdAt") VALUES (?,?,?,?,?)').bind('built-member','built-company','built-user','admin',Date.now()).run();
    const bearer = await new SignJWT({
      azp: 'built-client', client_id: 'built-client', scope: 'mcp:tools company:read sales:read policy:read reports:read',
      'https://learn-mcp.example/claims/org_id': 'built-company', 'https://learn-mcp.example/claims/user_id': 'built-user',
    }).setProtectedHeader({ alg: 'EdDSA', kid: 'built-test-key', typ: 'at+jwt' })
      .setIssuer(origin + '/api/auth').setAudience(origin + '/mcp').setSubject('built-user').setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    for (const widget of ['orders-table','sales-chart','order-form','task-status','dashboard','usage']) {
      const response = await fetch(origin + '/mcp', {
        method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'resources/read', 'Mcp-Name': `ui://stockroom/${widget}.html` },
        body: JSON.stringify({ jsonrpc: '2.0', id: widget, method: 'resources/read', params: {
          uri: `ui://stockroom/${widget}.html`, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'built-widget-test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
        } }),
      });
      const raw = await response.text();
      const diagnostic = raw.replaceAll(bearer, '[test-token]').replaceAll(TEST_BINDINGS.BETTER_AUTH_SECRET, '[test-key]').replaceAll(TEST_BINDINGS.REQUEST_STATE_HMAC_KEY, '[test-key]').slice(0, 300);
      assert.equal(response.status, 200, `${widget}: ${diagnostic}`);
      const body = JSON.parse(raw);
      assert.ok(!body.error, widget);
      const content = body.result.contents[0];
      assert.equal(content.mimeType, 'text/html;profile=mcp-app');
      assert.match(content.text, /^<!doctype html>/i);
      assert.match(content.text, /<script>/);
      assert.doesNotMatch(content.text, /<script[^>]+src=|<link[^>]+href=/);
    }
  } finally { await runtime.dispose(); }
});
