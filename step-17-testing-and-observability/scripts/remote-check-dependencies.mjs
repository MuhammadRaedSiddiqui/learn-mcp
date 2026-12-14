import { deploymentInventory } from './config.mjs';
import { readFileSync } from 'node:fs';
import { tenantDatabases, connectorUrl, withClient } from './database.mjs';
import { checkAccount, d1Json, cloudflare } from './cloudflare.mjs';
import { ACCOUNT_ID, targets } from './targets.mjs';

// Called only by explicit CLI commands. Importing the checker for tests opens no connections.
export function remoteCheckDependencies() {
  return {checkAccount,targets,tenantDatabases,connectorUrl,withClient,d1Json:sql=>d1Json(sql,'--remote'),cloudflare,
    accountId:ACCOUNT_ID,config:deploymentInventory()};
}
