import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { resourceAlias, textImports } from './build/text-imports.ts';
import { TEST_BINDINGS } from './test/runtime-config.ts';

const databaseUrl = process.env.STEP20_TEST_CONNECTOR;
const enterpriseUrl = process.env.STEP20_TEST_ENTERPRISE_CONNECTOR;
const queuePaths = process.env.STEP20_QUEUE_PATHS === 'true';
export default defineConfig({
  envDir: false,
  define: { __CAPTURE_TOOLS__: JSON.stringify(process.env.STEP20_TOOLS_SNAPSHOT === 'true') },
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
        durableObjects: { COMPANY_USAGE: { className: 'CompanyUsage', useSQLite: true }, USER_STATE: { className: "UserState", useSQLite: true }, COMPANY_EVENTS:{className:'CompanyEvents',useSQLite:true} },
        d1Databases: ["AUTH_DB"],
        kvNamespaces: ["TENANT_KV"],
        queueProducers: { ORDER_IMPORTS: 'learn-mcp-step-20-order-imports',EVENTS:'learn-mcp-step-20-events' },
        ...(queuePaths ? { queueConsumers: {
          'learn-mcp-step-20-order-imports': { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 3, deadLetterQueue: 'learn-mcp-step-20-order-imports-dlq' },
          'learn-mcp-step-20-order-imports-dlq': { maxBatchSize: 1, maxBatchTimeout: 0 },
          'learn-mcp-step-20-events': { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 3 },
        } } : {}),
        workflows: { SALES_REPORT: { name: 'learn-mcp-step-20-generate-sales-report', className: 'GenerateSalesReport' } },
        ...(databaseUrl ? { hyperdrives: {
          HYPERDRIVE: databaseUrl,
          ...(enterpriseUrl ? { HYPERDRIVE_ENTERPRISE: enterpriseUrl } : {}),
        } } : {}),
        bindings: {
          ...TEST_BINDINGS, CHATGPT_LISTED: 'false',
          ...(databaseUrl ? { STEP20_TEST_TENANT: process.env.STEP20_TEST_TENANT! } : {}),
        },
      },
      remoteBindings: false,
    }),
  ],
  test: {
    reporters: process.env.STEP20_TEST_VERBOSE === '1' ? ['verbose'] : ['default'],
    include: ["test/**/*.test.ts"],
    exclude: [
      ...(!databaseUrl ? ["test/sales.test.ts"] : []),
      ...(!enterpriseUrl ? ["test/tenancy/isolation.test.ts"] : []),
      ...(!enterpriseUrl ? ["test/retrieval.test.ts"] : []),
    ],
    // Allow the first request to start the local Workers runtime on slower machines.
    testTimeout: 30000,
    // Setup now exercises two-call consent for three companies; allow a cold
    // Windows Worker to perform those real D1/Neon round trips.
    hookTimeout: 30000,
    // PGlite multiplexes a single backend per tier; keep inherited suites serial.
    fileParallelism: false,
    maxWorkers: 1,
  },
});
