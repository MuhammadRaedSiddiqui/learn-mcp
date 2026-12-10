# Step 12 setup and remaining deployment work

Run commands in `C:\dev\learn-mcp\step-12-queues`. Do not paste credentials into chat. No earlier step resource may be reused. The deployment guard rejects placeholder IDs and Step 11 IDs.

Deployment completed on 2026-12-10 using the user-provided Hyperdrive IDs. `/mcp` returns HTTP 401 with OAuth metadata, and the advertised metadata URL returns HTTP 200. The setup commands below are reference instructions; do not recreate existing resources.

## Cloudflare (already provisioned)

Both queues, KV `2c62fcaea58045cdaac60611e704e918`, and D1 `7b6ceeda-4d1b-4c2b-958f-4f3f355bfa15` were created successfully. All three D1 migrations are applied and the config contains the new IDs. **Do not run the create commands below again**; they are a record of setup, not remaining work. Authentication succeeded with network access.

```powershell
$env:WRANGLER_LOG_PATH = Join-Path (Get-Location) '.wrangler/logs'
$env:WRANGLER_SEND_METRICS = 'false'
npx wrangler login --env-file ./test/local.public.vars
npx wrangler whoami --env-file ./test/local.public.vars
npx wrangler d1 create learn-mcp-step-12-auth --env-file ./test/local.public.vars
npx wrangler kv namespace create learn-mcp-step-12-tenants --env-file ./test/local.public.vars
npx wrangler queues create learn-mcp-step-12-order-imports --env-file ./test/local.public.vars
npx wrangler queues create learn-mcp-step-12-order-imports-dlq --env-file ./test/local.public.vars
```

Copy the new D1 and KV IDs into their bindings in `wrangler.jsonc`. If the D1 free-plan limit is reached, stop and choose an option in `../docs/costs-and-cleanup.md`; do not delete an earlier database.

```powershell
npx wrangler d1 migrations apply learn-mcp-step-12-auth --remote --env-file ./test/local.public.vars
```

## Neon and Hyperdrive (private manual steps)

In Neon, create a branch named `step-12` from `step-11`, preserving both `neondb` and `stockroom_enterprise`. Check the branch selector before each database operation. Never run the following SQL on main, production, or an earlier branch.

Create a fresh connector login privately in the new branch (replace the password placeholder yourself):

```sql
CREATE ROLE learn_mcp_step_12_connector LOGIN PASSWORD '<NEW_RANDOM_CONNECTOR_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
```

`db/step12-upgrade.sql` is generated from the preserved 12 historical migrations plus migrations 013 and 014. It checks their checksums, adopts inherited tables into the Step 12 owner, applies imports/RLS and grants the new connector access. Run it once in **each** database using Neon's SQL editor with `step-12` selected. Re-running is safe. The script contains no credentials. Refresh it with `node scripts/prepare-step12-migration.mjs` if migrations change.

The owner/connector remain subject to forced RLS. The Worker uses only Hyperdrive. Create these configs yourself because their commands contain private values:

```powershell
npx wrangler hyperdrive create learn-mcp-step-12-shared --connection-string '<STEP_12_NEON_CONNECTOR_URL_FOR_NEONDB>' --caching-disabled --sslmode require --update-config=false --env-file ./test/local.public.vars
npx wrangler hyperdrive create learn-mcp-step-12-enterprise --connection-string '<STEP_12_NEON_CONNECTOR_URL_FOR_STOCKROOM_ENTERPRISE>' --caching-disabled --sslmode require --update-config=false --env-file ./test/local.public.vars
```

Put only the resulting public IDs in `wrangler.jsonc` under `HYPERDRIVE` and `HYPERDRIVE_ENTERPRISE`. Do not use Step 11 IDs. Connection URLs must use `learn_mcp_step_12_connector`, never an owner/admin login.

## Auth secret and deployment

Run privately, entering a newly generated random secret at the prompt:

```powershell
npx wrangler secret put BETTER_AUTH_SECRET --name learn-mcp-step-12 --env-file ./test/local.public.vars
```

For local development only, create `.dev.vars` yourself from `.dev.vars.example` and fill its placeholders privately. Never copy Step 11's secret file. Offline tests need no `.dev.vars` or remote credentials.

```powershell
npm run ci
npm run deploy
curl.exe -i https://learn-mcp-step-12.bhairaed636.workers.dev/mcp
```

An unauthenticated `/mcp` request should return 401 with OAuth metadata, rather than 404/500. Connect through OAuth in ChatGPT, create/select a Step 12 company and sign in as its admin. The fresh D1 database intentionally does not inherit Step 11 accounts or companies. Use existing company customer/product IDs in CSV. The supplied sample uses demo customer/product ID `970001`; seed the Step 12 company with the copied `scripts/seed-step12-demo.mjs` workflow privately, or replace those IDs with your company's catalog IDs before importing. Row 17's `999999` must remain nonexistent to demonstrate a missing-customer error.

## Verification completed

Final verification on 2026-12-10: `npm run ci` passed typechecking, all 140 tests across 14 Workers-runtime suites, zero secret-pattern findings, and all 12 offline retrieval cases. The exact Step 11-to-12 upgrade SQL was applied twice successfully in a disposable database. Both Hyperdrive IDs are configured, and the Step 11 resource-ID scan and deployment guard pass. Cloudflare reports current deployed version `f04b315a-a47f-4e11-a3ce-55382a449ba1`. The public `/mcp` returns HTTP 401 with OAuth protected-resource metadata; the metadata document returns HTTP 200. Live queue inspection confirms the Step 12 main producer/consumer and DLQ consumer. Both saved client screenshots show 17 successful rows and the three deliberate failures. No new deployment was performed during final verification. Earlier Wrangler warnings concerned workers.dev and preview URLs defaulting to enabled.

## ChatGPT prompts after deployment

1. “Import the attached sample-orders.csv with bulk_import_orders. Use its CSV text exactly and show the returned import ID. Do not start the import twice.”
2. “Check get_import_status for import ID <IMPORT_ID>. If it is unfinished, check again until finished. Report rows done and rows failed.”
3. “Show the failed row numbers and reasons for import <IMPORT_ID>. Confirm that rows 5, 11 and 17 failed and the other 17 orders succeeded.”

In the Cloudflare dashboard, select the account → **Queues** (or **Storage & databases → Queues**) → `learn-mcp-step-12-order-imports`. Inspect its backlog/delivery metrics and consumer `learn-mcp-step-12`. Repeat for `learn-mcp-step-12-order-imports-dlq`; it has the same Worker as consumer. The DLQ is drained into per-row failure records, so a zero backlog does not mean no failures occurred. Use `get_import_status` for persisted results.

Capture ChatGPT evidence yourself after live testing. Reflection, screenshots, committing, pushing, tagging and submission stay with the learner.

Suggested commit: `step-12: add tenant-safe queued order imports and status tracking`
