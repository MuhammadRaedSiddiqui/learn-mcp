import { readFileSync } from 'node:fs';
export const ACCOUNT_ID = 'f52d1711723566b5ceb0b8d053a697e8';
export function targets() {
  const mode = process.env.STEP18_MODE || 'dev';
  if (!['dev','staging','production'].includes(mode)) throw Error('Invalid mode');
  const suffix = mode === 'dev' ? '' : '-' + mode;
  const t = JSON.parse(readFileSync(new URL(suffix ? '../targets'+suffix+'.json' : '../resource-targets.json', import.meta.url), 'utf8'));
  if (t.cloudflareAccountId !== ACCOUNT_ID || t.workerName !== 'learn-mcp-step-18'+suffix ||
      t.neonProjectName !== 'learn-mcp-2' || t.workerOrigin !== 'https://learn-mcp-step-18'+suffix+'.himoshi052.workers.dev') throw new Error('Step 18 resource target mismatch.');
  const parent = JSON.parse(readFileSync(new URL('../../step-17-testing-and-observability/resource-targets.json',import.meta.url),'utf8'));
  if (t.neonProjectId !== parent.neonProjectId || t.neonParentBranchId !== parent.neonBranchId ||
      t.neonBranchName !== 'step-18' + suffix) throw Error('Incorrect Step 18 branch metadata');
  const fields = ['neonBranchId','neonHost','d1DatabaseId','kvNamespaceId','hyperdriveSharedId','hyperdriveEnterpriseId'];
  const used = new Set(fields.map(key => parent[key].toLowerCase()));
  for (const file of ['resource-targets','targets-staging','targets-production']) {
    const other = JSON.parse(readFileSync(new URL('../'+file+'.json',import.meta.url),'utf8'));
    for (const key of fields) {
      const value = other[key].trim().toLowerCase();
      if (value.startsWith('pending')) continue;
      if (!value || used.has(value)) throw Error('Missing or reused resource in '+file+': '+key);
      used.add(value);
    }
  }
  return t;
}
