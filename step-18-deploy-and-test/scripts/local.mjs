import { spawn } from 'node:child_process';
import { workerConfig } from './config.mjs';

const task = process.argv[2];
const tasks = {
  dev: ['dev', '--mode', 'dev'],
  types: ['workers', 'types'],
  migrate: ['d1', 'migrations', 'apply', workerConfig.env.AUTH_DB.id, '--dir', './migrations', '--local'],
};
if (!(task in tasks)) throw new Error('Expected dev, types or migrate.');
const child = spawn(process.execPath, ['node_modules/cf/bin/cf', ...tasks[task]], { stdio: 'inherit' });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
