import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

// Only public tool definitions leave the Worker. Auth uses disposable test keys.
const env = { ...process.env, STEP17_TOOLS_SNAPSHOT: 'true', WRANGLER_SEND_METRICS: 'false' };
for (const key of Object.keys(env)) if (/^STEP17_TEST_|^NEON_|^HYPERDRIVE_LOCAL/i.test(key)) delete env[key];
const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/tools-snapshot.test.ts'], {
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
if (code !== 0) {
  console.error('Local tools/list snapshot harness failed. No snapshot was written.');
  process.exitCode = 1;
} else {
  const line = output.split(/\r?\n/).find(line => line.startsWith('TOOLS_SNAPSHOT:'));
  if (!line) throw new Error('Harness produced no tools/list snapshot.');
  const tools = JSON.parse(line.slice('TOOLS_SNAPSHOT:'.length));
  if (tools.length !== 31) throw new Error('Expected 31 real tool definitions.');
  await mkdir('evals', { recursive: true });
  await writeFile('evals/tools-snapshot.json', JSON.stringify(tools, null, 2) + '\n');
  console.log('Wrote 31 public definitions from authenticated local tools/list.');
}
