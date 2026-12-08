import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    // Allow the first request to start the local Workers runtime on slower machines.
    testTimeout: 15000,
  },
});
