import { readFile } from 'node:fs/promises';
const config = JSON.parse((await readFile('wrangler.jsonc','utf8')).replace(/^\s*\/\/.*$/gm, ''));
const previous = JSON.parse((await readFile('../step-11-durable-objects/wrangler.jsonc','utf8')).replace(/^\s*\/\/.*$/gm, ''));
const ids = c => [...c.d1_databases.map(x => x.database_id), ...c.kv_namespaces.map(x => x.id), ...c.hyperdrive.map(x => x.id)];
if (config.name !== 'learn-mcp-step-12' || config.vars.BETTER_AUTH_URL !== 'https://learn-mcp-step-12.bhairaed636.workers.dev' ||
    ids(config).some(id => /^0+$/.test(id.replaceAll('-', '')) || ids(previous).includes(id)) ||
    config.queues.consumers.some(c => !c.queue.startsWith('learn-mcp-step-12-'))) {
  throw new Error('Deployment blocked: provision isolated Step 12 D1, KV, Neon and Hyperdrive resources first. See SETUP.md.');
}
