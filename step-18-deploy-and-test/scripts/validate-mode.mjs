import assert from 'node:assert/strict';
import { targets, ACCOUNT_ID } from './targets.mjs';
import { validateResourceConfig } from './deployment-policy.mjs';

const mode = process.argv[2];
assert.ok(['dev','staging','production'].includes(mode), 'Specify a release mode');
process.env.STEP18_MODE = mode;
const { deploymentInventory } = await import('./config.mjs');
const actual = deploymentInventory();
const target = targets();
const origin = actual.vars.BETTER_AUTH_URL;
if (mode === 'production') {
  const url = new URL(origin);
  assert.ok(url.origin === origin && url.protocol === 'https:');
  target.workerOrigin = origin;
}
assert.ok(!Object.values(target).some(v => v.startsWith('PENDING')), 'Fill all public resource placeholders for ' + mode);
validateResourceConfig(actual, target, ACCOUNT_ID);
for (const other of ['dev','staging','production']) {
  if (other === mode) continue;
  process.env.STEP18_MODE = other;
  assert.notEqual(targets().workerOrigin, origin);
}
if (process.env.GITHUB_ACTIONS || process.env.MCP_URL) assert.equal(process.env.MCP_URL, origin + '/mcp', 'Wrong smoke endpoint');
console.log('Validated', actual.name, origin + '/mcp');
