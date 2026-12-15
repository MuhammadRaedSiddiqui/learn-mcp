import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import resourceTargets from './resource-targets.json' with { type: 'json' };

// Keep unprovisioned IDs as placeholders; public targets are updated only after approval.
function targetId(key: keyof typeof resourceTargets, placeholder: string): string {
  const value = resourceTargets[key];
  return value.startsWith('PENDING') ? placeholder : value;
}


const implementation = defineWorker({
  name: 'learn-mcp-step-17',
  compatibilityDate: '2026-12-14',
  entrypoint,
  exports: {
    UserState: exports.durableObject({ storage: 'sqlite' }),
    CompanyEvents: exports.durableObject({ storage: 'sqlite' }),
    GenerateSalesReport: exports.workflow({ name: 'learn-mcp-step-17-generate-sales-report' }),
  },
});
export default defineConfig({
  accountId: "be733d0f846d36991583f667e05faa05",
  worker: {
    ...implementation,
    compatibilityFlags: [
      "global_fetch_strictly_public",
      "fetch_redirect_error",
    ],
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 1, persist: true, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 1, persist: true },
    },
    triggers: [
      triggers.scheduled({
        schedule: "* * * * *",
      }),
      triggers.queue({
        deadLetterQueue: "learn-mcp-step-17-order-imports-dlq",
        maxBatchSize: 5,
        maxBatchTimeout: 5,
        maxConcurrency: 2,
        maxRetries: 3,
        name: "learn-mcp-step-17-order-imports",
      }),
      triggers.queue({
        maxBatchSize: 5,
        maxConcurrency: 1,
        maxRetries: 10,
        name: "learn-mcp-step-17-order-imports-dlq",
      }),
      triggers.queue({
        deadLetterQueue: "learn-mcp-step-17-events-dlq",
        maxBatchSize: 5,
        maxRetries: 3,
        name: "learn-mcp-step-17-events",
      }),
    ],
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-17.gfxposting.workers.dev"),
      EMBEDDER: bindings.text("workers-ai"),
      BETTER_AUTH_SECRET: bindings.secret(),
      REQUEST_STATE_HMAC_KEY: bindings.secret(),
      AUTH_DB: bindings.d1({
        name: "learn-mcp-step-17-auth",
        id: targetId('d1DatabaseId', "00000000-0000-0000-0000-000000000000"),
      }),
      HYPERDRIVE: bindings.hyperdrive({
        id: targetId('hyperdriveSharedId', "00000000000000000000000000000000"),
      }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
        id: targetId('hyperdriveEnterpriseId', "00000000000000000000000000000000"),
      }),
      TENANT_KV: bindings.kv({
        id: targetId('kvNamespaceId', "00000000000000000000000000000000"),
      }),
      ORDER_IMPORTS: bindings.queue({
        name: "learn-mcp-step-17-order-imports",
      }),
      EVENTS: bindings.queue({
        name: "learn-mcp-step-17-events",
      }),
      USER_STATE: bindings.durableObject({
        worker: implementation,
        exportName: "UserState",
      }),
      COMPANY_EVENTS: bindings.durableObject({
        worker: implementation,
        exportName: "CompanyEvents",
      }),
      SALES_REPORT: bindings.workflow({
        name: "learn-mcp-step-17-generate-sales-report",
        worker: implementation,
        exportName: "GenerateSalesReport",
      }),
      AI: bindings.ai({}),
      MCP_RATE_LIMIT: bindings.rateLimit({
        namespace: "17171214",
        simple: {
          limit: 120,
          period: 60,
        },
      }),
    },
    
    },
});
