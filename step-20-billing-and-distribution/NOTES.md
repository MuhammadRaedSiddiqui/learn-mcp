Live MCP Url: https://learn-mcp-step-20.himoshi052.workers.dev/mcp

# Stockroom billing proposal · Step 20

**Approved for local implementation.** Prices are monthly USD amounts per company in Stripe test mode. Every user in a company draws from the same allowance. There are no overage charges.

| Plan | Price | Units per UTC calendar month | Example use | Maximum modeled monthly cost |
| --- | ---: | ---: | --- | ---: |
| Free | $0 | 50 | A small trial with room for a full-year report | $0.10 incremental |
| Pro | $19 | 3,000 | Regular reporting and imports for a small business | $11 |
| Team | $59 | 12,000 | Several staff sharing the same allowance | $29 |

## How the limits protect costs

These are proposed budget ceilings, not provider quotes. Allow $0.001 per unit for Cloudflare requests, CPU, storage, queues, Workflows and AI, and $0.001 for Neon compute, storage and transfer. Allocate another $5 per paying company per month for shared infrastructure, including idle compute and scheduled work. At full use, Pro costs at most $5 + 3,000 × $0.002 under these assumptions. Team costs $5 + 12,000 × $0.002. That leaves $8 and $30 respectively before payment fees, support and tax.

A free company produces no revenue. Budget at most ten active trials per paying company ($1 of incremental cost at full use), with a separate $1 trial budget before the first subscriber. Keep the bootcamp on the existing free tiers. Calendar-month allowances cannot guarantee daily provider capacity. Keep short-term rate limits, bound query pages, report work, input sizes, AI tokens and retries, and stop new trials if the budget is exhausted.

Before selling, measure a full month of requests, Worker CPU, object operations, AI usage, database compute including wake-ups, storage and transfer. Include failed work, retries and zero-unit calls in the totals. Compare each operation's cost to its weight and divide fixed costs by paying companies. If either ceiling fails, reduce allowances or increase weights before launch. See the [bootcamp cost guide](../docs/costs-and-cleanup.md).

## What one unit buys

- An ordinary admitted tool invocation costs one unit. A report costs one unit per requested month, including 12 for a full year. An import costs one unit per started batch of 50 rows, up to 20 units for the existing 1,000-row maximum. These weights replace the ordinary one-unit charge.
- Always confirm a full year, a maximum-size import, or any operation using at least 10% of the monthly allowance. Show the cost, current usage and limit before spending. For example, a year costs 12 of 50 Free units (24%). Use form-mode elicitation with Step 16's expiring sealed requestState bound to company, user, tool, arguments and quoted cost. Offer an explicit two-call confirmation if forms are unavailable. Recheck on acceptance. A changed quote requires fresh consent.
- Plan inspection, upgrade initiation and cancellation of running work cost zero and remain reachable at the limit. Check identity, permissions, current plan and usage even for those calls and rate-limit them. Declines, invalid inputs, denials and confirmation prompts consume nothing. Charge once when work is admitted. A retry with the same operation ID, a queue redelivery or a workflow retry must not charge again. A separately requested new operation counts again.

## Where the server enforces the plan

1. Route every tools/call through one guard, including widget calls and resumed requests. Resolve verified membership and current role from Step 7. Never accept company identity from arguments. Read the company's current plan and entitlement version from Neon through the tenant helper. Use forced RLS and org_id in business keys. A confirmed absence of a plan means Free. A database error stops work with a retry message.
2. Derive the Durable Object name `org:<orgId>` from that verified company. In one storage transaction, check the UTC month, deduplicate the operation, compare used + requested with the limit and persist admission. Two simultaneous requests for the last unit cannot both win. Reset at 00:00 UTC on the first day of the next month. A mid-month change keeps usage. A downgrade below usage blocks new charged work until reset or a sufficient upgrade.
3. On refusal return a recoverable MCP tool error, for example “50 of 50 units used. Your allowance resets on 1 January 2027 at 00:00 UTC.” In a private connector, include an external account link for owners and admins. Tell members whom to contact. The account page must authenticate the visitor again. Never expose a reusable Checkout session in a shared result.
4. Bind queued work to its company, user, run ID and admission version. Before each report page, import write and publication, recheck membership, role and current entitlement. Stop with a recorded reason on cancellation or loss of authority, even if Free would permit a new request. Do not charge the job twice or prevent already admitted work from finishing merely because it used the last unit.
5. `get_my_plan` returns a short text summary plus a small read-only usage widget. In a listed ChatGPT deployment, `CHATGPT_LISTED=true` keeps enforcement, usage and reset information but hides plan names, prices, promotions, upgrade tools and links from metadata, text, structured results, errors and widgets.

## Payment outside chat

Only a current owner or admin may choose Pro or Team. The server maps that choice to a test price, creates a Stripe Checkout session and stores its ID, intended plan and verified company in Neon before releasing the URL. Return URL-mode `input_required` or a plain external link. The return page and chat reply can report pending status only. No card fields appear in chat or widgets.

At `/stripe`, verify the timestamped signature on the raw bytes before parsing, then reject live-mode events. Resolve the company only through the recorded session. For subscription events use the subscription-to-session association saved on verified completion. Retry unmatched early events safely. Ignore metadata for routing. Limit the webhook lookup to the matching company ID, then set the tenant with the Step 6 helper. Keep an unambiguous routing record for shared and dedicated databases.

Within a transaction, deduplicate by event ID, lock the plan row, verify payment status, price and subscription, and ignore stale events or superseded subscriptions. Reconcile ambiguous same-second updates against Stripe's current test subscription. Only verified events activate paid access. Scheduled cancellation retains access through the paid period. Effective cancellation returns the company to Free and invalidates outstanding paid jobs.

Design references are [lesson 17.9](https://agentfactory.panaversity.org/building-ai-workers/connectors-and-mcp/charging-for-a-connector/) and [lesson 20.15, payment checks](https://agentfactory.panaversity.org/building-ai-workers/mcp-apps/how-the-pieces-fit/#where-does-the-check-of-who-has-paid-go).

**Possible hardening later** — Retrieve the subscription on initial Checkout completion and verify its active status and actual price against the stored plan before granting paid access.

## Live test results

- **ChatGPT.** `get_my_plan` showed Free at 0 of 50 units. Report calls brought usage to 50 of 50. At the limit, `view_draft` refused the call and showed the reset time and a billing link. I followed `/billing` to Stripe test Checkout and upgraded to Pro. Stripe showed HTTP 200 for `checkout.session.completed`. Then `get_my_plan` showed `pro` at 50 of 3,000 units. One more call brought usage to 51.
- **Claude.** `get_my_plan` showed Pro at 51 of 3,000 units. Both clients used the same user and company, so they shared the allowance.
- **Screenshots.** [chatgpt.png](chatgpt.png) shows the limit refusal and Pro result. [claude.png](claude.png) shows the same Pro state.
- **MCP Inspector.** Codex used a separate company, Test B. OAuth succeeded with 38 tools. Free started at 0 of 50, the `RUN` form quoted the correct report costs, and `view_draft` was refused at 50 of 50. Browser restrictions stopped the run at Stripe Checkout before payment.

## Bugs found and fixed during live testing

- ChatGPT included extra metadata in its confirmation answer. The strict schema rejected it with `invalid_answer_shape`. The server now ignores unknown properties on the answer and its content while keeping every other confirmation check.
- Normal browser navigation to `GET /billing` could return `403 Forbidden origin`. Billing navigation now works, and POST requests still require the correct origin.
- `upgrade_plan` now includes a visible link to `/billing` when the client cannot open or finish the URL prompt.
- The report form accepts `RUN` in any letter case with surrounding whitespace.

## Local billing verification

The Step 20 billing suite passed all 14 tests with emulated Workers and local PGlite databases. With 47 of 50 units consumed, two members sent 20 simultaneous calls. Three were admitted and 17 were refused. Signed test fixtures covered raw byte tampering, replay, event ordering, cross-company metadata, subscription changes and cancellations during imports and reports. No provider was contacted for these checks.

Repeat locally from this directory with `npm test -- test/billing.test.ts`. The 63 Node checks also run. These local checks exclude live purchases, remote database verification and client rendering.

## Phase 6 local verification

All 388 tests passed on the full rerun. The nine Node files contributed 63 tests and the 29 Workers suites contributed 325, including the 14 billing cases. No tests were skipped. The Worker and all six widgets built. All three D1 migrations passed locally using the CLI's local simulator. No remote migration ran. Typecheck passed. The lint command uses strict unused-code, switch and reachability checks plus the bootcamp architecture checker over 50 source files, eight widget files and 38 input schemas.

The local Inspector 2.20.0 harness passed 12 checks using only loopback, including the usage widget resource, zero initial usage, two units used after two ordinary calls, and authentication and scope refusals. This does not verify a real client rendering or payment. See [the directory assessment](DISTRIBUTION.md) for release blockers.

For a repeat run use `npm run typecheck`, `npm run lint`, then `npm test` (includes the build). Run `npm run check:inspector` with a cached Inspector launcher in LOCAL_INSPECTOR_CLI for offline use. Review the GitHub Desktop file list including untracked files, since a plain git diff omits new files.

## Manual steps for me

These steps document the original setup. The Worker is now live. Check the existing resources in [resource-targets.json](resource-targets.json) before repeating any setup step. Run commands individually from this folder in PowerShell 7.3 or later. Do not run them as a batch.

### 1. Prepare the Step 20 compute

**Separate compute, pending your decision.** Only if the Step 20 branch still has no endpoint, the following creates its read-write compute. Check account costs first. The command selects public metadata only.

```powershell
$result = npx.cmd --yes --package=neon@9.15.5 neon api /projects/shy-tree-03096015/endpoints --method POST --field endpoint.branch_id=br-twilight-rain-bihh0im5 --field endpoint.type=read_write --output json | ConvertFrom-Json
$result.endpoint | Select-Object id, host, branch_id
```

Record the endpoint ID and direct hostname in the Step 20 targets and pinned checks before remote setup. Never share a connection string. Wait for separate migration approval and creation of the Step 20 connector role in both databases before creating Hyperdrive.

### 2. Approve migrations separately

First update the public endpoint placeholders in resource-targets.json and the pinned checks in scripts/neon-step20.ps1, scripts/neon-step20.mjs, scripts/check-remote-tenancy.mjs and scripts/rotate-connector.mjs. Confirm the parent branch, endpoint and two database names before proceeding.

Run these individually after approval. Local D1 passed already. If the migration files change, rerun `npm run db:migrate:local` first. Stop if the local migration or target check fails. Approve remote D1 and Neon independently. The Neon command covers both databases, so approve both targets explicitly. The D1 command targets the remote Step 20 auth database. The Neon migration command applies the pending SQL files (024 and 025 on an unchanged Step 19 clone) to both Step 20 databases. Enter passwords only at the masked prompts. Use a fresh random connector password of 32–128 alphanumeric characters. Save it privately for both Hyperdrive configurations.

```powershell
pwsh -NoProfile -File .\scripts\neon-step20.ps1 -Action CheckTarget
npx cf d1 migrations apply a6eb02b8-77e8-4cee-8d13-1c883bb360ba --dir ./migrations --mode dev
pwsh -NoProfile -File .\scripts\neon-step20.ps1 -Action Migrate
pwsh -NoProfile -File .\scripts\neon-step20.ps1 -Action Verify
```

### 3. Create the two Hyperdrive configurations

**Hyperdrive, later, in your own terminal.** Two ignored local JSON templates specify port 5432, caching disabled and the restricted Step 20 connector. In your editor replace the host and password placeholders for one file at a time. Use the direct Step 20 host and connector password. Do not use the owner password. The CLI passes the body as a process argument, so run privately. Keep only the returned config ID and remove the password from the local file immediately after use.

First create the shared configuration for `neondb`.

```powershell
node .\node_modules\cf\bin\cf hyperdrive create --mode dev --body (Get-Content -Raw -LiteralPath .\hyperdrive-shared.json)
```

Then create the dedicated configuration for `stockroom_enterprise`.

```powershell
node .\node_modules\cf\bin\cf hyperdrive create --mode dev --body (Get-Content -Raw -LiteralPath .\hyperdrive-enterprise.json)
```

Only the two Hyperdrive IDs belong in the deployment inventory. Keep secrets out of Git and chat.

Update the two IDs in resource-targets.json and scripts/rotate-connector.mjs. Run `node scripts/validate-mode.mjs dev` to check the completed public inventory.

After the inventory passes, rerun the local checks above. With separate permission for read-only remote verification, run the masked pre-deployment check below. Require both tiers to pass and a fresh pre-deployment receipt before proceeding.

```powershell
pwsh -NoProfile -File .\scripts\neon-step20.ps1 -Action PreDeploy
```

### 4. Create Stripe test products and monthly prices

In a private PowerShell 7 terminal, select the bootcamp Stripe test account. Run the following once. The script reads a test-only key from the process environment and prints product and price IDs. Keep the two price IDs for the next step. If interrupted, inspect the test catalog before retrying.

```powershell
$env:STRIPE_SECRET_KEY = Read-Host 'Stripe test secret key' -MaskInput
try { node .\scripts\stripe-prices.mjs } finally { Remove-Item Env:STRIPE_SECRET_KEY }
```

For optional local development use fresh independent auth and request-state secrets in an ignored local file based on .dev.vars.example. Never give the file or its contents to an assistant. The billing suite needs no real values.

### 5. Configure Worker secrets privately

Wait for the separate deployment approval before provisioning Worker secrets. Steps 4 and 15 used `wrangler secret put`. Their syntax differs from Step 20. Use only the following `cf workers secrets update <name> --mode dev` form with this step's cloudflare.config.ts. It matches [the repository CLI guide](../docs/cloudflare-cli-with-your-agent.md) and the installed CLI help. If the CLI requests initial Worker creation or an additional publish, stop for separate approval. Enter one value per prompt. Use a fresh auth secret and an independent HMAC key. Keep CHATGPT_LISTED set to false for private testing. Set it to true before building a public ChatGPT listing.

```powershell
npx cf workers secrets update BETTER_AUTH_SECRET --mode dev
npx cf workers secrets update REQUEST_STATE_HMAC_KEY --mode dev
npx cf workers secrets update STRIPE_SECRET_KEY --mode dev
npx cf workers secrets update STRIPE_PRO_PRICE_ID --mode dev
npx cf workers secrets update STRIPE_TEAM_PRICE_ID --mode dev
```

### 6. Register the test webhook and save its signing secret

Use HTTP POST at path `/stripe` on the Worker, separate from `/mcp`. The intended test endpoint is `https://learn-mcp-step-20.himoshi052.workers.dev/stripe`. Confirm the actual Worker origin before registering it. In Stripe test mode create an event destination for checkout.session.completed, checkout.session.async_payment_succeeded, customer.subscription.updated and customer.subscription.deleted. Use snapshot events. Enter this endpoint's signing secret privately.

```powershell
npx cf workers secrets update STRIPE_WEBHOOK_SECRET --mode dev
```

### 7. Phase 7 only, after explicit approval

All six secret bindings are declared in configuration. Prepare the test destination against the planned origin before first deployment so its signing secret is available. If Stripe needs an already live endpoint, stop and agree on a separate bootstrap deployment before proceeding. Never use a fake signing secret or disable verification.

With the deployment explicitly approved and the pre-deploy receipt still current, run `npm run deploy` once. Compare the returned origin with BETTER_AUTH_URL, the OAuth audience and the Stripe destination. If different, correct the configuration and obtain approval before any redeployment. Check the deployed MCP endpoint in Inspector, verify test-mode delivery in Stripe and record the verified live MCP URL at the top of these notes. Only then capture the ChatGPT usage evidence. Do not submit either directory packet.

### Review before committing by hand

Check that resource IDs belong to Step 20, migrations 001–023 are unchanged, the webhook verifies bytes before parsing, the narrow route ignores metadata, and the counter covers normal tools and Tasks. Check both listed and private surfaces, the test fixtures and the file list for credentials and private evidence. Keep the Hyperdrive JSON files, local variables, logs and reviewer credentials out of Git.

Suggested commit message — `Implement Step 20 tenant billing, metered MCP tools and directory review materials`.

## Practice 

Practice: 1 D, 2 B, 3 A, 4 C, 5 B, 6 A, 7 C, 8 D, 9 D, 10 A, 11 C, 12 B, 13 D, 14 C, 15 B.

## Reflection

- What I learned: The server has to check the company's plan and usage on every tool call, and only a verified Stripe webhook can turn on paid access.

- What was hard and how I got past it: ChatGPT added extra data to the confirm answer and my strict check rejected it, so I let it ignore unknown fields but kept the other checks.

- What I will learn on my own next: How to check the real subscription status and price with Stripe after checkout, before I give paid access.


