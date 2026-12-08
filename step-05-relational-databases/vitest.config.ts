import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
        bindings: {
          DATABASE_URL: process.env.TEST_DATABASE_URL!,
          BETTER_AUTH_URL: "http://localhost:8787",
          BETTER_AUTH_SECRET: "test-only-vitest-secret-never-use-in-production",
        },
      },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    // Allow the first request to start the local Workers runtime on slower machines.
    testTimeout: 30000,
  },
});
