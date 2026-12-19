# Step 18 manual setup

Use only the bootcamp Cloudflare account and Neon project recorded in the public targets. Run each remote command separately in PowerShell 7 after reviewing its destination. No sign-in, provision, migration, deployment or rollback was performed during local setup. Never put private values in Git or chat.

## 1. Select one environment

Start in C:\dev\learn-mcp\step-18-deploy-and-test. Run sections 1 through 6 once per mode. Production requires review before its first deployment. Check D1 quota first. If full, stop and review ../docs/costs-and-cleanup.md. Preserve graded steps.

```powershell
npm ci
$mode = 'dev' # repeat with 'staging', then 'production'
$env:STEP18_MODE = $mode
$file = if ($mode -eq 'dev') { 'resource-targets.json' } else { "targets-$mode.json" }
$t = Get-Content -Raw $file | ConvertFrom-Json
$w = $t.workerName
$env:CLOUDFLARE_ACCOUNT_ID = $t.cloudflareAccountId
npx cf accounts get
npx cf d1 list
```

Confirm the account, workers.dev subdomain and parent branch in the public files. For a production custom hostname set only productionDomain in cloudflare.config.ts. Leave empty for workers.dev. The Better Auth origin supplies the exact /mcp resource and audience. Reconnect all clients and replace tokens on every URL change.

## 2. Create isolated resources

Use a sanitized bootcamp Step 17 parent containing only synthetic data. Branches copy the parent’s initial state including roles. Never point these bindings at a parent or another environment. Rotate inherited login credentials in the new branch only. Use a different administrator password per branch. Check the branch name and direct endpoint in Neon.

```powershell
npx --yes --package=neon@9.15.5 neon branches create --project-id $t.neonProjectId --parent $t.neonParentBranchId --name $t.neonBranchName --no-secrets
npx cf d1 create --name "$w-auth"
npx cf kv namespaces create --title "$w-tenants"
npx cf queues create --queue-name "$w-order-imports-dlq"
npx cf queues create --queue-name "$w-order-imports"
npx cf queues create --queue-name "$w-events-dlq"
npx cf queues create --queue-name "$w-events"
```

Record neonBranchId, neonHost (direct host only), d1DatabaseId and kvNamespaceId in $file. Both neondb and stockroom_enterprise should exist in the clone. Stop if either is absent. Refresh the public metadata.

```powershell
$t = Get-Content -Raw $file | ConvertFrom-Json
npx cf d1 migrations apply $t.d1DatabaseId --dir ./migrations --mode $mode
```

## 3. Set migration credentials privately

In your editor create the ignored file .env.neon-step18.dev, .env.neon-step18.staging or .env.neon-step18.production. Use dotenv assignments for NEON_OWNER_URL and NEON_OWNER_URL_ENTERPRISE (direct administrator URLs for the two databases with sslmode=verify-full), STEP18_NEON_HOST and NEON_CONNECTOR_PASSWORD (fresh random alphanumeric string of at least 32 characters). Keep owner access on the trusted migration host. Only the connector goes into Hyperdrive. In .env.workers-ai.MODE with MODE replaced by the current mode, set WORKERS_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for the optional embedding seed. Use distinct scoped credentials.

```powershell
npm run migrate:all -- --execute-remote
```

## 4. Create both Hyperdrive configurations

The following local command writes a password-free template to ignored hyperdrive.json. Run it for shared, then repeat with enterprise. Edit the placeholder privately in each file before the create command. Use this mode’s connector password. Do not share output containing credentials. Delete the private file after each use.

```powershell
$tier = 'shared' # repeat with 'enterprise'
$db = if ($tier -eq 'shared') { 'neondb' } else { 'stockroom_enterprise' }
@{name="$w-$tier"; caching=@{disabled=$true}; origin=@{scheme='postgres'; host=$t.neonHost; port=5432; database=$db; user='learn_mcp_step_18_connector'; password='REPLACE_PRIVATELY'}} | ConvertTo-Json | Set-Content -Encoding utf8NoBOM hyperdrive.json
# Edit privately, then run separately
npx cf hyperdrive create --body (Get-Content hyperdrive.json -Raw)
```

Record hyperdriveSharedId and hyperdriveEnterpriseId in $file. Check that no PENDING entry remains for this environment. Deployment creates the Worker-local UserState and CompanyEvents Durable Objects, sales report Workflow and queue consumers. Workers AI uses an AI binding per Worker. Account-level billing and quotas still apply.

```powershell
node scripts/validate-mode.mjs $mode
npm run check:pre-deploy -- --execute-remote
```

## 5. Set Worker secrets

Use two different random secrets of at least 32 bytes per Worker at the hidden prompts. For local simulation create .dev.vars privately with the two names in .dev.vars.example as dotenv assignments. Never reuse live values. Run only the pair for the selected mode. If a first upload is needed, create an empty Worker shell of exactly that name in the bootcamp dashboard before setting secrets. Confirm each target.

```powershell
npx cf workers secrets update BETTER_AUTH_SECRET --mode dev --worker learn-mcp-step-18
npx cf workers secrets update REQUEST_STATE_HMAC_KEY --mode dev --worker learn-mcp-step-18
npx cf workers secrets update BETTER_AUTH_SECRET --mode staging --worker learn-mcp-step-18-staging
npx cf workers secrets update REQUEST_STATE_HMAC_KEY --mode staging --worker learn-mcp-step-18-staging
npx cf workers secrets update BETTER_AUTH_SECRET --mode production --worker learn-mcp-step-18-production
npx cf workers secrets update REQUEST_STATE_HMAC_KEY --mode production --worker learn-mcp-step-18-production
```

## 6. Bootstrap test identities

For first deployment only, approve the selected Worker and run the corresponding command below on the trusted deployment host. For production use the protected GitHub deployment after staging passes. If test accounts do not yet exist, bootstrap them during the first release window and rerun the gated job after configuring tokens. Do not mark the release healthy until smoke passes.

```powershell
npm run deploy:dev
# For staging only
npm run deploy:staging
```

Sign up three separate disposable users in this Worker’s sign-in flow. Use the shared admin, shared member and enterprise admin email addresses in that order. Use the resulting shared company ID for the eval fixtures. Run each command individually.

```powershell
npm run seed -- --execute-remote --remote SHARED_ADMIN_EMAIL SHARED_MEMBER_EMAIL ENTERPRISE_ADMIN_EMAIL
node scripts/seed-step18-demo.mjs --execute-remote SHARED_COMPANY_ID
npm run embed -- --execute-remote --remote
npm run check:post-seed -- --execute-remote
npx @modelcontextprotocol/inspector
```

Select Streamable HTTP, use the mode’s /mcp URL, complete OAuth in each company and obtain separate short-lived test tokens. Use the same PowerShell session for smoke, then close it to discard the test tokens. For a custom domain substitute its origin.

```powershell
$env:MCP_URL = $t.workerOrigin + '/mcp'
$env:MCP_TOKEN = Read-Host 'Shared test token' -MaskInput
npm run smoke
# Staging only
$env:MCP_TOKEN_B = Read-Host 'Enterprise test token' -MaskInput
$env:ORDER_A = '701'
$env:ORDER_B = '801'
npm run test:staging
```

## 7. Protect delivery before pushing

In the fork configure GitHub environments staging and production, each restricted to main. Require a production reviewer and prevent self-review where supported. If required reviewers are unavailable, keep production credentials absent. Protect main against direct pushes. GitHub cannot infer review approval from a YAML environment name alone.

For each environment add CLOUDFLARE_API_TOKEN (minimum required Worker deployment rights in the bootcamp account) and MCP_TOKEN as environment secrets. Set MCP_URL as an environment variable. The seeded order, customer and product IDs must match within each tier. For staging add secret MCP_TOKEN_B and variables ORDER_A=701 and ORDER_B=801. Refresh expired tokens. Leave optional ANTHROPIC_API_KEY absent. Only installations already providing that secret need ANTHROPIC_MODEL. Complete TEST-PLAN.md and attach the manual eval record before approval.

Use GitHub Desktop for review and Git operations. Check the release run and complete RELEASE-CHECKLIST.md. No .env files, .dev.vars, temporary request bodies or credential screenshots belong in Git.

[Cloudflare modes](https://developers.cloudflare.com/cf/projects/#modes) · [CI](https://developers.cloudflare.com/cf/ci/) · [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [Neon branch CLI](https://neon.com/docs/reference/cli-branches)
