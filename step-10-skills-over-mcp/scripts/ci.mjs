import { spawn } from 'node:child_process';

// Explicit environment selection prevents CI from loading any real credentials.
for (const script of ['typecheck', 'test', 'check:secrets', 'eval:retrieval']) {
  const env = { ...process.env, EMBEDDER: 'test' };
  for (const key of Object.keys(env)) if (/NEON_|TOKEN|SECRET|PASSWORD|HYPERDRIVE_LOCAL/.test(key)) delete env[key];
  console.log(`CI: ${script}`);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [process.env.npm_execpath, 'run', script], { env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', resolve);
  });
  if (code !== 0) { process.exitCode = 1; break; }
}
