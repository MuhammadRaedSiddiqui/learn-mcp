import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('deploy learn-mcp-step-17');
await import('./deploy-guard.mjs');
const { cloudflare } = await import('./cloudflare.mjs');
console.log(cloudflare(['deploy'], true));
