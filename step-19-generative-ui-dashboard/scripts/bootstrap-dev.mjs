// Signup uses local D1; no remote auth storage is attached.
process.argv[2] = 'dev';
await import('./local.mjs');
