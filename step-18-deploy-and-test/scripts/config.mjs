import { loadAndParseConfig } from '@cloudflare/config';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';

// Resolve the documented cf-worker import attribute without executing Worker code.
// This loader evaluates public config only; it does not resolve secret values.
const { config: configuration } = await loadAndParseConfig(fileURLToPath(new URL('../cloudflare.config.ts', import.meta.url)), { isPreview: false, mode: process.env.STEP18_MODE });

export const workerConfig = configuration.worker;
export const accountId = configuration.accountId;

// Derive the existing deployment checker's inventory from the typed config.
export function deploymentInventory() {
  const w = workerConfig, entries = Object.entries(w.env);
  const ofType = type => entries.filter(([, value]) => value.type === type);
  return {
    account_id: accountId, name: w.name, main: relative(fileURLToPath(new URL('../', import.meta.url)), w.entrypoint).replaceAll('\\', '/'),
    compatibility_date: w.compatibilityDate, compatibility_flags: w.compatibilityFlags,
    vars: Object.fromEntries(ofType('text').map(([key, b]) => [key, b.value])),
    secrets: { required: ofType('secret').map(([key]) => key) },
    d1_databases: ofType('d1').map(([binding, b]) => ({ binding, database_name: b.name, database_id: b.id })),
    kv_namespaces: ofType('kv').map(([binding, b]) => ({ binding, id: b.id })),
    hyperdrive: ofType('hyperdrive').map(([binding, b]) => ({ binding, id: b.id })),
    ai: { binding: ofType('ai')[0]?.[0] },
    durable_objects: { bindings: ofType('durable-object').map(([name, b]) => ({ name, class_name: b.exportName, script_name: b.worker })) },
    workflows: ofType('workflow').map(([binding, b]) => ({ binding, name: b.name, class_name: b.exportName })),
    queues: {
      producers: ofType('queue').map(([binding, b]) => ({ binding, queue: b.name })),
      consumers: w.triggers.filter(t => t.type === 'queue').map(t => ({
        queue: t.name, max_batch_size: t.maxBatchSize, max_batch_timeout: t.maxBatchTimeout,
        max_concurrency: t.maxConcurrency, max_retries: t.maxRetries, dead_letter_queue: t.deadLetterQueue,
      })),
    },
    triggers: { crons: w.triggers.filter(t => t.type === 'scheduled').map(t => t.schedule) },
    ratelimits: ofType('rate-limit').map(([name, b]) => ({ name, namespace_id: b.namespace, simple: b.simple })),
    observability: w.observability,
  };
}
