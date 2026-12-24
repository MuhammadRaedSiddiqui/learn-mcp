import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../wrangler.json' with { type: 'json' };
import pkg from '../package.json' with { type: 'json' };

const { production, staging } = config.env;
test('only the two approved deployment environments exist', () => {
  assert.deepEqual(Object.keys(config.env).sort(), ['production', 'staging']);
});
for (const [mode, target, name] of [
  ['production', production, 'learn-mcp-step-21'],
  ['staging', staging, 'learn-mcp-step-21-staging'],
]) {
  test(mode + ' targets the approved inventory Worker', () => assert.equal(target.name, name));
  test(mode + ' uses its own inventory auth migrations', () => {
    assert.equal(target.d1_databases.length, 1);
    assert.equal(target.d1_databases[0].binding, 'AUTH_DB');
    assert.equal(target.d1_databases[0].database_name, name + '-auth');
    assert.equal(target.d1_databases[0].migrations_dir, 'migrations');
  });
  test(mode + ' exposes a single shared inventory connector', () => {
    assert.deepEqual(target.hyperdrive.map(h => h.binding), ['HYPERDRIVE']);
    assert.equal(Object.hasOwn(target.hyperdrive[0], 'localConnectionString'), false);
  });
  test(mode + ' targets the correct OAuth origin', () => {
    const url = new URL(target.vars.BETTER_AUTH_URL);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname.split('.')[0], name);
    assert.equal(url.origin, target.vars.BETTER_AUTH_URL);
  });
  test(mode + ' deploy script explicitly selects its environment', () => {
    assert.ok(pkg.scripts[mode === 'production' ? 'deploy' : 'deploy:staging'].endsWith('--env ' + mode));
  });
}
test('D1 IDs are distinct across local, staging and production', () => {
  assert.equal(new Set([config, staging, production].map(t => t.d1_databases[0].database_id)).size, 3);
});
test('Hyperdrive IDs are distinct across local, staging and production', () => {
  assert.equal(new Set([config, staging, production].map(t => t.hyperdrive[0].id)).size, 3);
});
test('local staging uses separate persistence and a loopback issuer', () => {
  assert.match(pkg.scripts['dev:staging'], /--local .*localhost:8788 .*--persist-to .wrangler\/staging/);
});
test('only the public auth origin is in Worker variables', () => {
  for (const t of [config, staging, production]) assert.deepEqual(Object.keys(t.vars), ['BETTER_AUTH_URL']);
});

test('staging and production each bind their own SQLite UserState class', () => {
  assert.notEqual(staging.name, production.name);
  assert.deepEqual(config.migrations,[{tag:'v1',new_sqlite_classes:['UserState']}]);
  for(const target of [config,staging,production]){
    // No script_name means this environment owns the namespace.
    assert.deepEqual(target.durable_objects.bindings,[{name:'USER_STATE',class_name:'UserState'}]);
  }
});

test('staging and production use their assigned, independent Hyperdrive IDs', () => {
  const stagingId = staging.hyperdrive[0].id;
  const productionId = production.hyperdrive[0].id;
  assert.notEqual(stagingId, productionId);
  assert.equal(stagingId, '422ff0f790824ecea284f85ab5f918bc');
  assert.equal(productionId, '5cc44d07de9f42198232f4889b711748');
});

test('the 25 manual evaluations have prompts, expected actions and screens, with space for human results',()=>{
  const lines=readFileSync('NOTES.md','utf8').split(/\r?\n/);
  assert.ok(lines.includes('| # | Role | Prompt | Expected tool or refusal | Expected screen | Environment | Result |'));
  const rows=lines.filter(line=>/^\| \d+ \| (Staff|Manager) \|/.test(line));
  assert.equal(rows.length,25);
  rows.forEach((row,index)=>{
    const cells=row.split('|').slice(1,-1).map(s=>s.trim());
    assert.equal(cells.length,7);
    assert.equal(Number(cells[0]),index+1);
    assert.ok(cells.slice(1,5).every(Boolean));
  });
});
test('the two deployed environments collect redacted logs and sampled traces',()=>{
  for (const target of [production,staging]){
    const o=target.observability;
    assert.ok(o.enabled && o.logs.enabled && o.traces.enabled);
    assert.equal(o.redact_query_string,true);
    assert.equal(o.logs.invocation_logs,false);
    assert.ok(o.traces.head_sampling_rate>0 && o.traces.head_sampling_rate<=1);
  }
});
