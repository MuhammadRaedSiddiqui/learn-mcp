import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";
import dev from './resource-targets.json' with { type: 'json' };
export default defineConfig(({ mode }) => {
  if (mode && mode !== 'dev') throw Error('Step 20 has one environment');
  const t = dev, name = t.workerName, origin = t.workerOrigin;
  // Cloudflare binds queues by name. Keep the provisioned IDs in the inventory.
  const queues = new Map([
    [t.orderImportsQueueId, name + '-order-imports'],
    [t.orderImportsDlqId, name + '-order-imports-dlq'],
    [t.eventsQueueId, name + '-events'],
    [t.eventsDlqId, name + '-events-dlq'],
  ]);
  if (queues.size !== 4 || [...queues.keys()].some(id => !/^[a-f0-9]{32}$/.test(id))) {
    throw Error('Expected four distinct Step 20 queue IDs');
  }
  const implementation = defineWorker({
    name,
    compatibilityDate: '2026-12-20',
    entrypoint,
    exports: {
      CompanyUsage: exports.durableObject({ storage: 'sqlite' }),
      UserState: exports.durableObject({ storage: 'sqlite' }),
      CompanyEvents: exports.durableObject({ storage: 'sqlite' }),
      GenerateSalesReport: exports.workflow({ name: name + '-generate-sales-report' }),
    },
  });
  return {
    accountId: t.cloudflareAccountId,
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
          deadLetterQueue: queues.get(t.orderImportsDlqId)!,
          maxBatchSize: 5,
          maxBatchTimeout: 5,
          maxConcurrency: 2,
          maxRetries: 3,
          name: queues.get(t.orderImportsQueueId)!,
        }),
        triggers.queue({
          maxBatchSize: 5,
          maxConcurrency: 1,
          maxRetries: 10,
          name: queues.get(t.orderImportsDlqId)!,
        }),
        triggers.queue({
          deadLetterQueue: queues.get(t.eventsDlqId)!,
          maxBatchSize: 5,
          maxRetries: 3,
          name: queues.get(t.eventsQueueId)!,
        }),
      ],
      env: {
        BETTER_AUTH_URL: bindings.text(origin),
        CHATGPT_LISTED: bindings.text("false"),
        EMBEDDER: bindings.text("workers-ai"),
        BETTER_AUTH_SECRET: bindings.secret(),
        REQUEST_STATE_HMAC_KEY: bindings.secret(),
        STRIPE_SECRET_KEY: bindings.secret(),
        STRIPE_WEBHOOK_SECRET: bindings.secret(),
        STRIPE_PRO_PRICE_ID: bindings.secret(),
        STRIPE_TEAM_PRICE_ID: bindings.secret(),
        COMPANY_USAGE: bindings.durableObject({ worker: implementation, exportName: "CompanyUsage" }),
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
          name: queues.get(t.orderImportsQueueId)!,
        }),
        EVENTS: bindings.queue({
          name: queues.get(t.eventsQueueId)!,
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
          namespace: t.rateLimitNamespace,
          simple: {
            limit: 120,
            period: 60,
          },
        }),
      },
    },
  };
});
