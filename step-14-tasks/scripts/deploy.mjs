import './deploy-guard.mjs';
import { cloudflare } from './cloudflare.mjs';
console.log(cloudflare(['deploy','--name','learn-mcp-step-14'], true));
