import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { deploymentInventory, workerConfig } from '../scripts/config.mjs';
import { validateResourceConfig } from '../scripts/deployment-policy.mjs';
import { targets, ACCOUNT_ID } from '../scripts/targets.mjs';

const old = JSON.parse(readFileSync(new URL('./configuration-baseline.json', import.meta.url), 'utf8'));
test('typed configuration carries every prior deployment setting and binding', () => {
  const actual = deploymentInventory();
  const current = targets();
  // The baseline fixes binding names/settings; only provisioned IDs are dynamic.
  const ids = { TENANT_KV: current.kvNamespaceId, HYPERDRIVE: current.hyperdriveSharedId,
    HYPERDRIVE_ENTERPRISE: current.hyperdriveEnterpriseId };
  for (const key of ['name','main','account_id','compatibility_date','compatibility_flags','vars','secrets','d1_databases','kv_namespaces','hyperdrive','queues','workflows','triggers','ai','ratelimits']) {
    const expected = structuredClone(old[key]);
    if (key === 'd1_databases') expected.forEach(binding => {
      delete binding.migrations_dir;
      binding.database_id = current.d1DatabaseId;
    });
    if (key === 'kv_namespaces' || key === 'hyperdrive') expected.forEach(binding => { binding.id = ids[binding.binding]; });
    assert.deepEqual(JSON.parse(JSON.stringify(actual[key])), expected, `Carry-over: ${key}`);
  }
  assert.deepEqual(actual.durable_objects.bindings.map(({ script_name, ...b }) => b), old.durable_objects.bindings);
  for (const name of ['CompanyUsage','UserState','CompanyEvents']) assert.deepEqual(workerConfig.exports[name], { type: 'durable-object', storage: 'sqlite' });
  assert.deepEqual(workerConfig.exports.GenerateSalesReport, { type: 'workflow', name: old.workflows[0].name });
  assert.equal(actual.observability.enabled, true);
  assert.equal(actual.observability.redactQueryString, true);
  assert.deepEqual(actual.observability.logs,{enabled:true,headSamplingRate:1,persist:true,invocationLogs:false});
  assert.deepEqual(actual.observability.traces,{enabled:true,headSamplingRate:1,persist:true});
  if (current.hyperdriveSharedId.startsWith('PENDING')) {
    assert.throws(() => validateResourceConfig(actual, current, ACCOUNT_ID), /match the regular expression/);
    // Check the complete inventory with only the unprovisioned bindings substituted.
    const mock = JSON.parse(readFileSync(new URL('./mock-targets.json', import.meta.url), 'utf8'));
    const complete = { ...current, hyperdriveSharedId: mock.hyperdriveSharedId,
      hyperdriveEnterpriseId: mock.hyperdriveEnterpriseId, neonHost: mock.neonHost };
    validateResourceConfig({ ...actual, hyperdrive: actual.hyperdrive.map(h => ({...h,
      id: h.binding === 'HYPERDRIVE' ? complete.hyperdriveSharedId : complete.hyperdriveEnterpriseId })) }, complete, ACCOUNT_ID);
  } else validateResourceConfig(actual, current, ACCOUNT_ID);
  assert.ok(!JSON.stringify(workerConfig).includes('step-17'));
});

test('database and provisioning entrypoints default to dry run before credentials or network', () => {
  for (const script of ['migrate-all','embed','seed','seed-step20-demo','check-parent','check-remote-tenancy','check-post-seed']) {
    const result = spawnSync(process.execPath, [`scripts/${script}.mjs`], { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
    assert.match(result.stdout, /^Dry run:/, script);
  }
  const local = readFileSync(new URL('../scripts/local.mjs', import.meta.url), 'utf8');
  assert.match(local, /'--dir', '\.\/migrations', '--local'/);
});
