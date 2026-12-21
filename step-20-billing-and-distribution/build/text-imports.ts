import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// Widgets and MCP skills are resource bodies, not Vite HTML entrypoints/assets.
export function textImports(): Plugin {
  return {
    name: 'mcp-resource-text', enforce: 'pre',
    load(id) {
      if (/\.(html|md)$/.test(id)) return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
    },
  };
}
export const resourceAlias = [{ find: /^zod\/v4$/, replacement: 'zod' }];
