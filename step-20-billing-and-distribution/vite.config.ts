import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { resourceAlias, textImports } from './build/text-imports.ts';

export default defineConfig({
  // Build/type checks must not load private .dev.vars or .env files.
  envDir: false, publicDir: false,
  resolve: { alias: resourceAlias },
  plugins: [textImports(), cloudflare({ remoteBindings: false })],
  server: { host: '127.0.0.1', port: 8787 },
});
