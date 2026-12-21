// Run the repository's architecture lint with Git Bash on Windows.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const gitBash = join(process.env.ProgramFiles ?? '', 'Git', 'bin', 'bash.exe');
const shell = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';
const result = spawnSync(shell, ['scripts/check-architecture.sh'], { stdio:'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
