import { deploymentInventory } from './config.mjs';
import { readFileSync } from 'node:fs';
import { targets, ACCOUNT_ID } from './targets.mjs';
import { validateReceiptStage, validateResourceConfig } from './deployment-policy.mjs';
const t = targets();
const config = deploymentInventory();
validateResourceConfig(config, t, ACCOUNT_ID);
const ids = [...config.d1_databases.map(x=>x.database_id), ...config.kv_namespaces.map(x=>x.id), ...config.hyperdrive.map(x=>x.id)];
if (config.account_id !== ACCOUNT_ID || config.name !== t.workerName || config.vars.BETTER_AUTH_URL !== t.workerOrigin ||
    ids.some(id => !id || /^0+$/.test(id.replaceAll('-',''))) || config.queues.consumers.some(c=>!c.queue.startsWith('learn-mcp-step-17-')) ||
    config.workflows[0]?.name !== 'learn-mcp-step-17-generate-sales-report') throw new Error('Deployment blocked: configure new-account Step 17 resources first.');
const evidence = JSON.parse(readFileSync('.wrangler/remote-checks.json','utf8'));
validateReceiptStage(evidence);
if (!evidence.passed || evidence.accountId !== ACCOUNT_ID || evidence.host !== t.neonHost || evidence.projectId !== t.neonProjectId ||
    evidence.branchId !== t.neonBranchId || Date.now()-evidence.checkedAt>24*60*60*1000 || JSON.stringify(evidence.resourceIds)!==JSON.stringify(ids))
  throw new Error('Deployment blocked: rebuild and remote tenant checks must pass for these resources within 24 hours.');
