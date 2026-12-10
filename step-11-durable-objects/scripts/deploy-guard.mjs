import { readFile } from 'node:fs/promises';
const config = await readFile('wrangler.jsonc','utf8');
if (!config.includes('"name": "learn-mcp-step-11"') || /00000000|localhost:8787/.test(config)) {
  throw new Error('Deployment blocked: provision Step 11 resources and approve the Step 11 auth origin first.');
}
