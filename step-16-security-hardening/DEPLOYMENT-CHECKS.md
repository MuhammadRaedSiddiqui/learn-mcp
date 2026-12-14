# Deployment verification stages

Run commands from this step directory in your own terminal. These commands read
private Neon settings themselves; do not paste credentials into chat.

## Before deployment

`npm run check:pre-deploy` (equivalently `node scripts/check-remote-tenancy.mjs`)
checks the approved Cloudflare account, configured and live D1/KV IDs, both
Hyperdrive origins and disabled query caching, private Neon settings, all 20
migration checksums in both databases, connector privileges, and forced RLS on
every business table. It does not require users, seeded companies, or embeddings.

The connector must have exactly one membership: `learn_mcp_step_16_outbox`,
without administrative grant rights. Extra direct grants and grants reachable
through the outbox role fail. Both connector and service role retain their
restricted privilege flags.

Only this pre-deploy command writes `.wrangler/remote-checks.json`, and only if
all checks pass. It removes an earlier receipt before rechecking, so a failed
retry cannot leave old authorization behind. The compatibility readiness command
delegates to the same pre-deploy command. Tests use memory storage, never the
real receipt file.

The deploy guard still requires matching account, resource IDs, project, branch
and host, and a passing receipt from the past 24 hours. It additionally refuses
legacy receipts with no stage, post-seed results, and invalid/future timestamps.

## After deployment and seeding

`npm run check:post-seed` (equivalently `node scripts/check-post-seed.mjs`)
verifies both D1 companies, their admins and shared member, tenant routes, sales
data, populated isolation sentinels and hidden foreign rows, product vectors,
and the three policy documents with embedded passages.

This command cannot write or refresh a deployment receipt. Passing pre-deploy
checks does not claim that these later checks passed.

## Local verification

`npm run test:deployment-checks` runs offline stage, allowlist, receipt lifecycle,
and real disposable PostgreSQL role-traversal tests. These tests also run as part
of `npm test`. They use fixed public fixtures and no real credential files.
