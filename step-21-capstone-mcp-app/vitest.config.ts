import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { resourceAlias, textImports } from './build/text-imports.ts';
import { TEST_BINDINGS } from './test/runtime-config.ts';

export default defineConfig({
  envDir: false,
  resolve: { alias: resourceAlias },
  plugins: [
    textImports(),
    cloudflareTest({
      // Explicit emulated bindings prevent Wrangler from loading .dev.vars.
      main: "./src/index.ts",
      config: false,
      miniflare: {
        compatibilityDate: "2026-12-15",
        compatibilityFlags:['global_fetch_strictly_public','fetch_redirect_error'],
        durableObjects: { USER_STATE: { className: 'UserState', useSQLite: true } },
        d1Databases: ["AUTH_DB"],
        hyperdrives: { HYPERDRIVE: process.env.STEP21_TEST_DB! },
        bindings: TEST_BINDINGS,
      },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    maxWorkers: 1,
  },
});
