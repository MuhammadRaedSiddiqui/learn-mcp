import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { bindings, exports, defineConfig, defineWorker } from "cf/config";
import local from './wrangler.json' with { type: 'json' };

// Local build and type generation only. Release targets live in Wrangler.
export default defineConfig(({ mode }) => {
  if (mode && mode !== 'dev') throw Error('Use Wrangler for named environments');
  const name = 'learn-mcp-step-21';
  const implementation = defineWorker({
    name, compatibilityDate: '2026-12-15', entrypoint,
    exports: { UserState: exports.durableObject({ storage: 'sqlite' }) },
  });
  return {
    worker: {
      ...implementation,
      compatibilityFlags: ['global_fetch_strictly_public', 'fetch_redirect_error'],
      observability: {
        enabled:true, redactQueryString:true,
        logs:{enabled:true,invocationLogs:false,headSamplingRate:1,persist:true},
        traces:{enabled:true,headSamplingRate:0.1,persist:true},
      },
      env: {
        BETTER_AUTH_URL: bindings.text(local.vars.BETTER_AUTH_URL),
        BETTER_AUTH_SECRET: bindings.secret(),
        REQUEST_STATE_HMAC_KEY: bindings.secret(),
        USER_STATE: bindings.durableObject({worker: implementation, exportName: 'UserState'}),
        AUTH_DB: bindings.d1({ name: name + '-auth', id: local.d1_databases[0].database_id }),
        HYPERDRIVE: bindings.hyperdrive({ id: local.hyperdrive[0].id }),
      },
    },
  };
});
