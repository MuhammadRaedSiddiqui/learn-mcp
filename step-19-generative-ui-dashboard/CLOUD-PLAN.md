# Step 19 deployment approval sheet

Nothing on this sheet has been run against an account. Review each section separately. Use PowerShell 7 from `C:\dev\learn-mcp\step-19-generative-ui-dashboard`. Use only the bootcamp accounts.

## Target and quota check

The first line of Step 18 NOTES.md points to the production Worker. Its targets-production.json records project `learn-mcp-2` and branch `step-18-production` (`br-misty-band-bik67ati`). This is the proposed **parent for Step 19**. The production branch's own parent was `br-withered-cell-biawou6f`. The live routing still requires a read-only check before cloning.

Reserve one Neon branch and its compute endpoint, one Worker, one D1, one KV namespace, two Hyperdrive configurations, four queues, two SQLite Durable Object classes, one Workflow and one cron trigger. Allow for Workers AI use, rate limiting, logs and traces. Preserve earlier graded deployments. Stop if capacity is unavailable.

After quota confirmation and approval, these checks identify the account, list existing resources and compare Step 18's two Hyperdrive origins against its recorded database target. They create no account resources.

```powershell
$env:CLOUDFLARE_ACCOUNT_ID = 'f52d1711723566b5ceb0b8d053a697e8'
$env:STEP19_MODE = 'dev'
npx cf accounts get
npx cf d1 list
npx cf kv namespaces list
npx cf queues list
npx cf hyperdrive list
node scripts/check-parent.mjs --execute-remote
```

Confirm the account ID above, both database names, the direct host, disabled caching, project, branch ID and branch name. If the live parent differs, stop before creating anything.

## Provision only after approval

Each line creates the named resource. The Neon branch inherits the two business databases, tables, rows and roles. Verify that the parent contains bootcamp data only. D1 is the new sign-in store. KV holds tenant settings. The imports and events queues each have a separate dead-letter queue.

```powershell
npx --yes --package=neon@9.15.5 neon branches create --project-id shy-tree-03096015 --parent br-misty-band-bik67ati --name step-19 --no-secrets
npx cf d1 create --name learn-mcp-step-19-auth
npx cf kv namespaces create --title learn-mcp-step-19-tenants
npx cf queues create --queue-name learn-mcp-step-19-order-imports-dlq
npx cf queues create --queue-name learn-mcp-step-19-order-imports
npx cf queues create --queue-name learn-mcp-step-19-events-dlq
npx cf queues create --queue-name learn-mcp-step-19-events
```

Record only the new public `neonBranchId`, direct `neonHost`, `d1DatabaseId` and `kvNamespaceId` in resource-targets.json. Confirm the branch is distinct from Step 18 and rotate inherited login passwords on the new branch only. No additional Neon project or dedicated database is planned.

## Schema approval

Set up the private, ignored `.env.neon-step19.dev` locally. The owner URLs are for migration scripts only. Use direct Step 19 endpoints with `sslmode=verify-full`. Keep all private values out of chat.

```dotenv
NEON_OWNER_URL=<direct Step 19 owner URL for neondb>
NEON_OWNER_URL_ENTERPRISE=<direct Step 19 owner URL for stockroom_enterprise>
STEP19_NEON_HOST=<new direct endpoint hostname only>
NEON_CONNECTOR_PASSWORD=<fresh random alphanumeric value of at least 32 characters>
```

The first command applies the auth schema locally. The second applies the three auth migrations to the new remote D1. The third prepares the Step 19 owner, connector and outbox roles and applies pending ledger migrations to both databases on the clone. Migration 023 transfers privileges and retires old connector access there. No cost data is added.

```powershell
$t = Get-Content resource-targets.json -Raw | ConvertFrom-Json
npx cf d1 migrations apply $t.d1DatabaseId --dir ./migrations --mode dev --local
npx cf d1 migrations apply $t.d1DatabaseId --dir ./migrations --mode dev
npm run migrate:all -- --execute-remote
```

## Private steps for the account owner

After separate approval, create the two Hyperdrive configurations yourself. Run this local template step once after recording the new public host. It writes password-free templates to ignored files. Edit the placeholders privately with the new Step 19 connector password before running the two create commands. Never share the files or their contents.

```powershell
$t = Get-Content resource-targets.json -Raw | ConvertFrom-Json
if ($t.neonHost -like 'PENDING*' -or $t.neonHost -match '-pooler\.') { throw 'Confirm the new direct host first' }
foreach ($tier in 'shared','enterprise') {
  $db = if ($tier -eq 'shared') { 'neondb' } else { 'stockroom_enterprise' }
  $file = "hyperdrive-$tier.json"
  if (Test-Path -LiteralPath $file) { throw 'Template already exists' }
  @{name="learn-mcp-step-19-$tier"; caching=@{disabled=$true}; origin=@{scheme='postgres'; host=$t.neonHost; port=5432; database=$db; user='learn_mcp_step_19_connector'; password='REPLACE_PRIVATELY'}} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $file -Encoding utf8NoBOM
}
```

The first command creates shared Hyperdrive for neondb. The second creates enterprise Hyperdrive for stockroom_enterprise. Both disable query caching.

```powershell
npx cf hyperdrive create --body (Get-Content hyperdrive-shared.json -Raw)
npx cf hyperdrive create --body (Get-Content hyperdrive-enterprise.json -Raw)
```

Record the two public IDs in `hyperdriveSharedId` and `hyperdriveEnterpriseId`. These validation commands check the public bindings, migrations, privileges and RLS. The preflight refreshes a local verification receipt.

```powershell
node scripts/validate-mode.mjs dev
npm run check:pre-deploy -- --execute-remote
```

If Cloudflare requires an existing Worker before setting secrets, creating the empty `learn-mcp-step-19` shell in the dashboard also needs approval. Use the same Worker for deployment. Run each secret command yourself at its hidden prompt. Use distinct fresh values, each from at least 32 random bytes. The first protects Better Auth and the second binds confirmations to their original request.

```powershell
npx cf workers secrets update BETTER_AUTH_SECRET --mode dev --worker learn-mcp-step-19
npx cf workers secrets update REQUEST_STATE_HMAC_KEY --mode dev --worker learn-mcp-step-19
```

Local tests do not require `.dev.vars`. For local interactive development only, create it yourself from `.dev.vars.example` with these two assignments, replacing each placeholder privately. Never reuse deployed secrets.

```dotenv
BETTER_AUTH_SECRET=<fresh local random 32-byte value encoded as 64 hex characters>
REQUEST_STATE_HMAC_KEY=<different local random 32-byte value encoded as 64 hex characters>
```

## Separate deployment approval

```powershell
npm run deploy
```

This runs `node scripts/validate-mode.mjs dev && npm run build:widgets && cf deploy --mode dev`. It publishes only `learn-mcp-step-19`, registers UserState and CompanyEvents, the learn-mcp-step-19-generate-sales-report Workflow, queue consumers, the every-minute cron, rate-limit namespace 19191200, Workers AI binding and observability. No staging or production suffix is used. The planned endpoint is `https://learn-mcp-step-19.himoshi052.workers.dev/mcp`. Verify unauthenticated rejection and authenticated discovery before recording a live URL.

## After deployment and separate seed approval

Create three throwaway users through Step 19 sign-up. Set the email variables locally to their respective sign-up addresses. The first seed creates the two companies and sample sales. Set `$sharedCompanyId` from its output for the second command, which adds September–November 2026 demonstration orders for that shared company. Check that their dates match the manual evaluation. Historical forecasts need three preceding months of sales or must display insufficient history.

```powershell
npm run seed -- --execute-remote --remote $sharedAdminEmail $sharedMemberEmail $enterpriseAdminEmail
node scripts/seed-step19-demo.mjs --execute-remote $sharedCompanyId
```

The inherited semantic search checks also need the embedding seed. It uses Workers AI quota and writes the seeded vectors to Neon. Review that usage separately. The account owner privately configures `.env.workers-ai.dev` with WORKERS_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID if approved. The second command checks seeded isolation and retrieval.

```powershell
npm run embed -- --execute-remote --remote
npm run check:post-seed -- --execute-remote
```

Run the worksheet in evals/dashboard-results.md. Record actual host behavior before writing evaluation conclusions. Capture two distinct intents as claude.png and chatgpt.png with private details cropped. The learner owns Git, practice questions, reflection and submission.
