import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const databaseUrl = process.env.STEP07_TEST_CONNECTOR;
const enterpriseUrl = process.env.STEP07_TEST_ENTERPRISE_CONNECTOR;
export default defineConfig({
  envDir: false,
  plugins: [
    cloudflareTest({
      // Explicit emulated bindings prevent Wrangler from loading .dev.vars.
      main: "./src/index.ts",
      config: false,
      miniflare: {
        compatibilityDate: "2026-12-08",
        d1Databases: ["AUTH_DB"],
        kvNamespaces: ["TENANT_KV"],
        ...(databaseUrl ? { hyperdrives: {
          HYPERDRIVE: databaseUrl,
          ...(enterpriseUrl ? { HYPERDRIVE_ENTERPRISE: enterpriseUrl } : {}),
        } } : {}),
        bindings: {
          ...(databaseUrl ? { STEP07_TEST_TENANT: process.env.STEP07_TEST_TENANT! } : {}),
          BETTER_AUTH_URL: "http://localhost:8787",
          BETTER_AUTH_SECRET: "test-only-vitest-secret-never-use-in-production",
        },
      },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    exclude: [
      ...(!databaseUrl ? ["test/sales.test.ts"] : []),
      ...(!enterpriseUrl ? ["test/tenancy/isolation.test.ts"] : []),
    ],
    // Allow the first request to start the local Workers runtime on slower machines.
    testTimeout: 30000,
  },
});
