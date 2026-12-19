# Step 18 release checklist

## Before release

- [ ] Complete [manual setup](MANUAL-TODO.md). Verify the bootcamp account, unique resource IDs and branch hosts, query caching disabled, current tokens and target URLs. Check secret files stay ignored.
- [ ] Bump package.json, lockfile root and src/index.ts together. Use patch for fixes, minor for compatible features and major for breaking changes. Keep old fields during migration. Date the changelog and record compatibility notes.
- [ ] **Expand, then deploy, then contract.** Add compatible schema first, migrate both databases and D1, backfill and verify. Deploy code compatible with old and new data. Remove old columns only after previous versions and queued jobs can no longer need them.
- [ ] Check the previous healthy version ID and migration compatibility. Save deployment IDs, revisions and timestamps separately. A Worker rollback does not undo data, queued messages, secrets changed outside the version or domain changes.
- [ ] Run npm ci, npm run typecheck, npm test and bash scripts/check-architecture.sh. Local workerd is pinned to its supported 2026-12-15 date. The deployed config uses 2026-12-19.
- [ ] When the URL changes the token audience changes. Update MCP_URL, reconnect Inspector and ChatGPT and replace CI tokens.

## Promotion

[Cloudflare CI](https://developers.cloudflare.com/cf/ci/) records the mode in prebuilt output. The workflow builds once **per release mode from the same GitHub commit**. Each clean job runs the widget build and cf build --mode for its own mode, then cf deploy --prebuilt in that workspace. The dev build tests the bundle locally. Never send staging output to production.

- [ ] Verify the filtered push checks and main branch protection. Pull requests have no deploy trigger. Compare both jobs’ Git SHA with the approved source.
- [ ] Check staging smoke and both directions of the live isolation suite. The broader local suite also checks RLS directly with disposable databases. Never run its setup against live data.
- [ ] Require the optional connector evaluation to pass every selected case when configured. With no key the log must say “skipped: no key, manual eval record required”. Complete [the client record](TEST-PLAN.md) before approval.
- [ ] Approve through the protected production environment only after reviewing evidence. Confirm production smoke, release version and URL. Use GitHub Desktop for the release tag after validation.

## Gradual rollout and recovery

The ordinary CI deploy switches traffic in full. For an explicitly approved gradual release hold the ordinary deployment and use the following procedure instead from the reviewed SHA on the trusted host. Use only compatible versions with unchanged bindings and triggers. Do not use a split during a Durable Object migration. Never run this production procedure as a practice drill.

```powershell
New-Item -ItemType Directory -Force .wrangler
$w = 'learn-mcp-step-18-production'
node scripts/validate-mode.mjs production
npx cf workers deployments list --worker $w
npm run build:widgets
npx cf build --mode production
npx cf workers versions create --prebuilt
npx cf workers versions list --worker $w
$old = Read-Host 'Previous healthy version UUID'
$new = Read-Host 'New version UUID'
function Set-StockroomTraffic([int]$percent) {
  $versions = @()
  if ($percent -lt 100) { $versions += @{version_id=$old; percentage=(100-$percent)} }
  if ($percent -gt 0) { $versions += @{version_id=$new; percentage=$percent} }
  ConvertTo-Json -InputObject $versions -Compress | Set-Content -Encoding utf8NoBOM .wrangler/versions.json
  npx cf workers deployments create --worker $w --strategy percentage --versions '@.wrangler/versions.json'
}
Set-StockroomTraffic 10
# Review smoke and metrics before each increase
Set-StockroomTraffic 50
Set-StockroomTraffic 100
# Recovery only, after confirming the old ID and compatibility
Set-StockroomTraffic 0
```

For rollback from a regular release use the same function with the previous healthy ID as $old and 0 percent new traffic. Check deployment history, run npm run smoke and verify traces. If resources were deleted or migrations prevent rollback, stop promotion and ship a compatible fix.

## First hour

- [ ] At 0, 5, 15, 30 and 60 minutes compare request counts, 401/403/429/5xx, CPU, per-tool failure rates and p95 latency with the prior version.
- [ ] Follow request IDs from sanitized tool logs to traces. Check auth audience errors, D1 failures, Hyperdrive latency, AI failures, Durable Object exceptions, queue retries and DLQ depth, Workflow failures and stuck reports. Never record request bodies, tokens or tenant payloads.
- [ ] Stop on isolation failure or incorrect writes. Contain access immediately. For failed smoke, sustained elevated errors or latency, halt traffic increases, assess rollback safety, restore the healthy version and repeat verification.

## Staging-only practice

**Result pending. No account commands run.** Require separate approval for each remote action including checks. Pause concurrent staging releases. Start with a clean local copy at version 0.1.0 and a staging test token. Execute one line at a time. Compare returned Worker and version IDs after each deploy.

```powershell
$w = 'learn-mcp-step-18-staging'
$env:STEP18_MODE = 'staging'
$env:MCP_URL = 'https://learn-mcp-step-18-staging.himoshi052.workers.dev/mcp'
$env:MCP_TOKEN = Read-Host 'Staging test token' -MaskInput
npm run deploy:staging
npx cf workers deployments list --worker $w
$a = Read-Host 'Version A UUID from the active staging deployment'
npm run smoke
```

For B temporarily change only the MCP server version in src/index.ts from 0.1.0 to 0.1.1. Save the original text and restore it immediately after B, even if deployment fails. Do not commit this drill.

```powershell
npm run deploy:staging
npx cf workers deployments list --worker $w
npm run smoke
New-Item -ItemType Directory -Force .wrangler
ConvertTo-Json -InputObject @(@{version_id=$a; percentage=100}) -Compress | Set-Content -Encoding utf8NoBOM .wrangler/restore-a.json
npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '@.wrangler/restore-a.json'
npx cf workers deployments list --worker learn-mcp-step-18-staging
npm run smoke
npm run test:staging
```

Set the second token and order IDs from manual setup before the last check. Verify 100% A, successful read and no new errors.

| UTC | Revision | A | B | Restored deployment | Smoke | Isolation | Evidence |
|---|---|---|---|---|---|---|---|
| Pending | — | — | — | — | Not run | Not run | Awaiting staging resources and approvals |

[Workers gradual deployments](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/) · [Rollback constraints](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
