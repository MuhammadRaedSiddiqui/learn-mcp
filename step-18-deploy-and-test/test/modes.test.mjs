import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAndParseConfig } from '@cloudflare/config';
import { fileURLToPath } from 'node:url';

test('isolated mode identities, bindings and queue triggers', async () => {
  const seen = new Set();
  for (const mode of ['dev','staging','production']) {
    const { config: { worker: w } } = await loadAndParseConfig(
      fileURLToPath(new URL('../cloudflare.config.ts',import.meta.url)), {isPreview:false,mode});
    const name = 'learn-mcp-step-18' + (mode === 'dev' ? '' : '-' + mode);
    assert.equal(w.name,name);
    if (mode !== 'production') assert.ok(!w.domains?.length);
    const host = w.domains?.[0] || name + '.gfxposting.workers.dev';
    assert.equal(w.env.BETTER_AUTH_URL.value,'https://' + host);
    assert.equal(w.env.AUTH_DB.name,name+'-auth');
    assert.equal(w.env.AI.type,'ai');
    assert.equal(w.env.SALES_REPORT.name,name+'-generate-sales-report');
    assert.equal(w.env.USER_STATE.worker,name);
    assert.equal(w.env.COMPANY_EVENTS.worker,name);
    const queues = w.triggers.filter(t => t.type === 'queue');
    for (const q of [w.env.ORDER_IMPORTS,w.env.EVENTS]) {
      assert.ok(q.name.startsWith(name + '-'));
      assert.equal(queues.find(t=>t.name===q.name)?.deadLetterQueue,q.name+'-dlq');
    }
    for (const value of [host,w.env.MCP_RATE_LIMIT.namespace,w.env.AUTH_DB.id,w.env.HYPERDRIVE.id,
      w.env.HYPERDRIVE_ENTERPRISE.id,w.env.TENANT_KV.id,...queues.map(q=>q.name)]) {
      assert.ok(value && !seen.has(value), 'duplicate or absent '+value);
      seen.add(value);
    }
  }
});
