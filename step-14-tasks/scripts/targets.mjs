import { readFileSync } from 'node:fs';
export const ACCOUNT_ID = 'be733d0f846d36991583f667e05faa05';
export function targets() {
  const t = JSON.parse(readFileSync(new URL('../resource-targets.json', import.meta.url), 'utf8'));
  if (t.cloudflareAccountId !== ACCOUNT_ID || t.workerName !== 'learn-mcp-step-14' ||
      t.neonProjectName !== 'learn-mcp-2' || t.workerOrigin !== 'https://learn-mcp-step-14.gfxposting.workers.dev') throw new Error('Step 14 resource target mismatch.');
  return t;
}
