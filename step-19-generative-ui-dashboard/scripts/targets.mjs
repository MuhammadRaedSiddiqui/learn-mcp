import { readFileSync } from 'node:fs';
export const ACCOUNT_ID = 'f52d1711723566b5ceb0b8d053a697e8';
export function targets() {
  const mode = process.env.STEP19_MODE || 'dev';
  if (mode !== 'dev') throw Error('Invalid mode');
  const t = JSON.parse(readFileSync(new URL('../resource-targets.json',import.meta.url),'utf8'));
  if (t.cloudflareAccountId !== ACCOUNT_ID || t.workerName !== 'learn-mcp-step-19' ||
      t.neonProjectName !== 'learn-mcp-2' || t.workerOrigin !== 'https://learn-mcp-step-19.himoshi052.workers.dev') throw new Error('Step 19 resource target mismatch.');
  const parent = JSON.parse(readFileSync(new URL('../../step-18-deploy-and-test/targets-production.json',import.meta.url),'utf8'));
  if (t.neonProjectId !== parent.neonProjectId || t.neonParentBranchId !== parent.neonBranchId ||
      t.neonBranchName !== 'step-19') throw Error('Incorrect Step 19 branch metadata');
  const fields = ['neonBranchId','neonHost','d1DatabaseId','kvNamespaceId','hyperdriveSharedId','hyperdriveEnterpriseId'];
  const used = new Set(fields.map(key => parent[key].toLowerCase()));
  for (const key of fields) {
    const value = t[key].trim().toLowerCase();
    if (value.startsWith('pending')) continue;
    if (!value || used.has(value)) throw Error('Missing or reused resource: '+key);
    used.add(value);
  }
  return t;
}
