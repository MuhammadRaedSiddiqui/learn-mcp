import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { readFileSync } from 'node:fs';
import { TEST_BINDINGS } from './test/runtime-config.ts';

const databaseUrl = process.env.STEP17_TEST_CONNECTOR;
const enterpriseUrl = process.env.STEP17_TEST_ENTERPRISE_CONNECTOR;
export default defineConfig({
  envDir: false,
  plugins: [
    { name:'widget-html-as-text', enforce:'pre', load(id) {
      if (id.endsWith('.html') || id.endsWith('.md')) return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
    } },
    cloudflareTest({
      // Explicit emulated bindings prevent Wrangler from loading .dev.vars.
      main: "./src/index.ts",
      config: false,
      miniflare: {
        compatibilityDate: "2026-12-14",
        compatibilityFlags:['global_fetch_strictly_public','fetch_redirect_error'],
        durableObjects: { USER_STATE: { className: "UserState", useSQLite: true }, COMPANY_EVENTS:{className:'CompanyEvents',useSQLite:true} },
        d1Databases: ["AUTH_DB"],
        kvNamespaces: ["TENANT_KV"],
        queueProducers: { ORDER_IMPORTS: 'learn-mcp-step-17-order-imports',EVENTS:'learn-mcp-step-17-events' },
        workflows: { SALES_REPORT: { name: 'learn-mcp-step-17-generate-sales-report', className: 'GenerateSalesReport' } },
        ...(databaseUrl ? { hyperdrives: {
          HYPERDRIVE: databaseUrl,
          ...(enterpriseUrl ? { HYPERDRIVE_ENTERPRISE: enterpriseUrl } : {}),
        } } : {}),
        bindings: {
          ...TEST_BINDINGS,
          ...(databaseUrl ? { STEP17_TEST_TENANT: process.env.STEP17_TEST_TENANT! } : {}),
        },
      },
      remoteBindings: false,
    }),
  ],
  test: {
    reporters: process.env.STEP17_TEST_VERBOSE === '1' ? ['verbose'] : ['default'],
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
