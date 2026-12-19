import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import dev from './resource-targets.json' with { type: 'json' };
import staging from './targets-staging.json' with { type: 'json' };
import production from './targets-production.json' with { type: 'json' };

// Optional production hostname only, without scheme or path.
const productionDomain = '';
export default defineConfig(({ mode }) => {
  let t: typeof dev;
  let namespace: string;
  switch (mode) {
    case undefined:
    case 'dev': t = dev; namespace = '18191200'; break;
    case 'staging': t = staging; namespace = '18191201'; break;
    case 'production': t = production; namespace = '18191202'; break;
    default: throw new Error('Unknown Step 18 mode');
  }
  const name = t.workerName;
  const domain = mode === 'production' ? productionDomain : '';
  const origin = domain ? 'https://' + domain : t.workerOrigin;
  const implementation = defineWorker({
    name,
    compatibilityDate: '2026-12-19',
    entrypoint,
    exports: {
      UserState: exports.durableObject({ storage: 'sqlite' }),
      CompanyEvents: exports.durableObject({ storage: 'sqlite' }),
      GenerateSalesReport: exports.workflow({ name: name + '-generate-sales-report' }),
    },
  });
  return {
    accountId: "be733d0f846d36991583f667e05faa05",
    worker: {
      ...implementation,
      ...(domain ? { domains: [domain] } : {}),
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
          deadLetterQueue: name + '-order-imports-dlq',
          maxBatchSize: 5,
          maxBatchTimeout: 5,
          maxConcurrency: 2,
          maxRetries: 3,
          name: name + '-order-imports',
        }),
        triggers.queue({
          maxBatchSize: 5,
          maxConcurrency: 1,
          maxRetries: 10,
          name: name + '-order-imports-dlq',
        }),
        triggers.queue({
          deadLetterQueue: name + '-events-dlq',
          maxBatchSize: 5,
          maxRetries: 3,
          name: name + '-events',
        }),
      ],
      env: {
        BETTER_AUTH_URL: bindings.text(origin),
        EMBEDDER: bindings.text("workers-ai"),
        BETTER_AUTH_SECRET: bindings.secret(),
        REQUEST_STATE_HMAC_KEY: bindings.secret(),
        AUTH_DB: bindings.d1({
          name: name + '-auth',
          id: t.d1DatabaseId,
        }),
        HYPERDRIVE: bindings.hyperdrive({
          id: t.hyperdriveSharedId,
        }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
          id: t.hyperdriveEnterpriseId,
        }),
        TENANT_KV: bindings.kv({
          id: t.kvNamespaceId,
        }),
        ORDER_IMPORTS: bindings.queue({
          name: name + '-order-imports',
        }),
        EVENTS: bindings.queue({
          name: name + '-events',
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
          name: name + '-generate-sales-report',
          worker: implementation,
          exportName: "GenerateSalesReport",
        }),
        AI: bindings.ai({}),
        MCP_RATE_LIMIT: bindings.rateLimit({
          namespace,
          simple: {
            limit: 120,
            period: 60,
          },
        }),
      },
    },
  };
});
