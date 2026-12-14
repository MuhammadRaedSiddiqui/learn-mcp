// The inherited script name no longer implies remote access. Always local.
process.argv[2] = 'migrate';
await import('./local.mjs');
