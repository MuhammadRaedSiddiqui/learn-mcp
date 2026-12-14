// Run by the learner in their authenticated terminal. No shell quoting or secrets.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
// Yargs treats a value beginning with SQL's `--` comment marker as an option.
// This fixed diagnostic has whole-line comments only. Pass one SELECT argument.
const query = readFileSync(new URL('./inspect-chatgpt-oauth.sql', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(line => !line.trimStart().startsWith('--')).join(' ').trim();
if (!query.startsWith('SELECT ')) throw new Error('Expected the read-only diagnostic SELECT.');
const flags = process.argv.includes('--check-args') ? ['--help'] : ['--remote', '--json'];
const result = spawnSync(process.execPath, [wrangler, 'd1', 'execute',
  'learn-mcp-step-17-auth', `--command=${query}`, ...flags], {
  cwd: directory, stdio: 'inherit', shell: false,
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
