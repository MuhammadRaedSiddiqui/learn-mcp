import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const stateFile = '.wrangler/step10-hyperdrive.json';
const role = 'learn_mcp_step_10_connector';
let privateValues = [];

// Preserve error wording, replacing only private values and connection strings.
export function redact(text, values = privateValues) {
  for (const value of [...new Set(values)].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(value, '[REDACTED]');
  }
  return text.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[REDACTED CONNECTION STRING]');
}

async function wrangler(args, childEnv) {
  const result = await new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args,
      '--env-file', './test/local.public.vars'], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolveResult({ code, stdout, stderr }));
  });
  if (result.code !== 0) {
    throw new Error(`Wrangler exited with code ${result.code}.\n${redact(result.stderr + result.stdout)}`);
  }
  return result.stdout.replace(/\u001b\[[0-9;]*m/g, '');
}

export async function main() {
  // Never print this file or copy its credentials into Wrangler configuration.
  const settings = parseEnv(await readFile('.env.neon-step10', 'utf8'));
  privateValues = Object.entries({ ...process.env, ...settings })
    .filter(([key]) => /TOKEN|SECRET|PASSWORD|NEON_OWNER_URL/.test(key)).map(([, value]) => value);
  const shared = new URL(settings.NEON_OWNER_URL);
  const enterprise = new URL(settings.NEON_OWNER_URL_ENTERPRISE);
  const password = settings.NEON_CONNECTOR_PASSWORD;
  if (![shared, enterprise].every(url => ['postgres:', 'postgresql:'].includes(url.protocol)) ||
    shared.hostname !== settings.STEP10_NEON_HOST || !shared.hostname.endsWith('.neon.tech') ||
    shared.host !== enterprise.host || /-pooler\./i.test(shared.hostname) ||
    enterprise.pathname !== '/stockroom_enterprise' || shared.pathname === enterprise.pathname ||
    shared.pathname.length < 2 || !/^[!-~]{20,}$/.test(password ?? '')) {
    throw new Error('Use both direct Step 10 database URLs, matching STEP10_NEON_HOST, and a connector password of at least 20 characters.');
  }
  // Also redact encoded forms if an upstream command includes them in an error.
  privateValues = privateValues.flatMap(value => [value, encodeURIComponent(value)]);
  const config = JSON.parse((await readFile('wrangler.jsonc', 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
  if (config.name !== 'learn-mcp-step-10') throw new Error('Refusing to modify a Worker other than learn-mcp-step-10.');
  let state = {};
  try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const targets = [
    { binding: 'HYPERDRIVE', name: 'learn-mcp-step-10-shared', placeholder: '00000000000000000000000000000019', url: shared },
    { binding: 'HYPERDRIVE_ENTERPRISE', name: 'learn-mcp-step-10-enterprise', placeholder: '00000000000000000000000000000029', url: enterprise },
  ];
  for (const target of targets) {
    const binding = config.hyperdrive?.find(item => item.binding === target.binding);
    if (!binding || (binding.id !== target.placeholder && binding.id !== state[target.binding])) {
      throw new Error(`Refusing to replace an unexpected ${target.binding} ID.`);
    }
  }
  const childEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') };
  for (const key of Object.keys(childEnv)) if (/^NEON_|^WORKERS_AI_API_TOKEN$|HYPERDRIVE_LOCAL/.test(key)) delete childEnv[key];
  await mkdir('.wrangler', { recursive: true });
  for (const target of targets) {
    if (!state[target.binding]) {
      const output = await wrangler(['hyperdrive', 'create', target.name,
        '--origin-scheme', 'postgresql', '--origin-host', target.url.hostname,
        '--origin-port', target.url.port || '5432', '--database', decodeURIComponent(target.url.pathname.slice(1)),
        // Hyperdrive's default require mode validates via WebPKI. verify-full
        // additionally requires a separately uploaded CA certificate ID.
        '--origin-user', role, '--origin-password', password, '--sslmode', 'require',
        '--caching-disabled', '--update-config=false'], childEnv);
      const id = output.match(/config:\s*([a-f0-9]{32})\b/i)?.[1];
      if (!id) throw new Error('Creation returned no recognized ID. Check Cloudflare before retrying to avoid a duplicate config.');
      state[target.binding] = id;
      // Persist IDs only so a failed second creation can resume the first safely.
      await writeFile(stateFile, JSON.stringify(state, null, 2) + '\n');
    }
    const output = await wrangler(['hyperdrive', 'get', state[target.binding]], childEnv);
    const details = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));
    if (details.name !== target.name || details.caching?.disabled !== true ||
      details.origin?.host !== target.url.hostname || details.origin?.user !== role ||
      details.origin?.database !== decodeURIComponent(target.url.pathname.slice(1))) {
      throw new Error(`Hyperdrive verification failed for ${target.binding}; wrangler.jsonc was not updated.`);
    }
    console.log(`${target.binding}: ${state[target.binding]}; verified caching.disabled=true.`);
  }
  for (const target of targets) config.hyperdrive.find(item => item.binding === target.binding).id = state[target.binding];
  await writeFile('wrangler.jsonc', '// Step 10 resource IDs; Hyperdrive query caching verified disabled.\n' + JSON.stringify(config, null, 2) + '\n');
  console.log('Both verified Hyperdrive IDs saved to wrangler.jsonc. Stopping before D1 or KV creation.');
}

if (import.meta.main) await main().catch(error => {
  console.error(redact(String(error.message)));
  process.exitCode = 1;
});
