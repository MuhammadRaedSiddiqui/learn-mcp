// Public disposable credentials for local tests only. Never deploy these.
export const TEST_BINDINGS = {
  EMBEDDER: 'test',
  BETTER_AUTH_URL: 'http://localhost:8787',
  BETTER_AUTH_SECRET: 'test-only-vitest-secret-never-use-in-production',
  REQUEST_STATE_HMAC_KEY: 'test-only-request-state-hmac-key-not-for-production',
};
