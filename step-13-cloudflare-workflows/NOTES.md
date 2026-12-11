https://learn-mcp-step-13.gfxposting.workers.dev/mcp

Deployed and publicly verified on 2026-12-11. Exactly one production deployment was run. Worker version: `8651caad-b9fa-4c8c-83f1-6e63b7485763`.

## Shared resources

Step 13 runs on a new Cloudflare account (`be733d0f846d36991583f667e05faa05`) and a new Neon project (`learn-mcp-2`) because the older account and project were full and their earlier steps must remain available for grading. No earlier step's cloud resources are reused. Within Step 13, the MCP Worker and its Workflow use this step's own auth D1, tenant KV and Hyperdrive bindings. The new project's existing root branch holds `neondb` for shared-tier companies and `stockroom_enterprise` for the dedicated company; no Step 13 child branch was created.

## Live endpoint verification

- `npm run deploy`: exit 0; receipt and resource-target guard passed, and the wrapper rechecked `whoami` before the single deployment.
- Unauthenticated GET `/mcp`: HTTP **401**.
- `WWW-Authenticate`: `Bearer resource_metadata="https://learn-mcp-step-13.gfxposting.workers.dev/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"`.
- GET the advertised metadata document: HTTP **200**, with `resource` equal to the live `/mcp` URL and authorization server `https://learn-mcp-step-13.gfxposting.workers.dev/api/auth`.
- This verifies public routing and OAuth discovery. Authenticated report execution in Inspector, Claude and ChatGPT still needs the learner's sign-in and evidence.

## Durable report behavior

The Workflow `GenerateSalesReport` implements `generate_sales_report`. Its saved params contain only `orgId`, `userId`, `requestId`, `runId`. The year and all report data are in tenant-scoped Neon tables. No role, secret or connection string is persisted in params.

Initialization freezes the maximum eligible order ID in the run row. Pages use an `(order_id,line_no)` cursor, so a large order can span pages without double-counting orders. New orders beyond the boundary are excluded. This is a bounded scan of recorded sales, not a database-wide snapshot held open during human approval.

Every database step uses three retries with exponential backoff starting at five seconds and a two-minute wall timeout. The free plan allows 1024 steps and a 1 MiB result per step. This job caps its scan at 900 pages of 100 lines, leaving room for lifecycle and failure steps. A page returns at most 64 KiB of reduced totals; exceeding a bound ends the run with a safe failure. Full grouped totals are combined/stored inside Neon, not accumulated in Workflow state.

Idempotency:

- Initialize: run status transitions conditionally; its persisted high-water mark is reused after an uncertain commit.
- Read/compute page: the page's partial totals are saved with `(org_id,run_id,page)` in one transaction; retry returns that exact saved partial.
- Save report: upsert on `(org_id,run_id)` produces exactly one row, and never overwrites a published report.
- Await approval: conditional status update retains any recorded approver. `waitForEvent` persists the wait and releases CPU/connections; 24 hours without approval ends as expired.
- Approve: store the verified admin ID, then send an event. An uncertain delivery can be retried by the same admin. Duplicate events cannot publish twice.
- Publish: lock the company-owned run, verify the recorded approver, recheck the approver's current admin membership and starter's current membership in D1 immediately before the Neon write. Permission loss returns refused, not a retried exception. First publication timestamp/approver are preserved. D1 authority and Neon publication are separate systems; this check does not claim a distributed transaction.
- Finish/failure: conditional terminal status prevents terminal outcomes being overwritten on replay; reasons contain no driver messages or stacks.

Tools use strict Zod 4 schemas. Start is a non-idempotent write, status is an idempotent read, approval sends a non-idempotent event. All are scoped to this service/company. A missing run and a foreign company's run return the same not-found message. The status result contains only progress, a bounded final summary, or a reason and next action.

## MCP Inspector / client check

1. Launch the Inspector yourself with `npx @modelcontextprotocol/inspector --server-url https://learn-mcp-step-13.gfxposting.workers.dev/mcp --transport http`. Use the local URL printed by Inspector, complete OAuth as the shared admin, and choose **Stockroom Shared**. The Inspector command has not been run by the agent. Official guide: https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector.
2. Call `start_sales_report` with `{"year":2026}`. Save the run ID; do not start again just to check progress.
3. Call `get_report_status` with `{"runId":"<RUN_ID>"}` until `waiting`. The admin then calls `approve_report` with that ID.
4. Poll until `done`; verify the short revenue/order/product/customer summary. For the seeded 2026 data, before any later sales are added, expect 11 orders, 6 products, 6 customers and revenue 690.00. This is an expected seeded result for the learner to verify, not a claim of an authenticated live test.
5. Reconnect as enterprise admin. Check and approve the shared run: both must return `Report not found.` Try approval as shared member: it must be refused.
6. To demonstrate authority loss safely, use the automated local test instead of changing graded users: it accepts approval, demotes the admin before publication, then verifies `refused` and no publication.

ChatGPT prompts:

- “Start a sales report for 2026. Return its run ID immediately; don't start another run.”
- “Check report <RUN_ID>. Keep checking until it needs approval or reaches a terminal result. Show its current step.”
- “As the company admin, approve report <RUN_ID>, then check until it is published or explain why publication was refused.”

Cloudflare dashboard: select account `be733d0f846d36991583f667e05faa05` → Workflows → `learn-mcp-step-13-generate-sales-report` → Instances → the run ID. Inspect named steps and retry attempts. The Worker serving MCP is `learn-mcp-step-13`.

Safe retry demonstration (local only, off in production): `npm.cmd test -- test/reports.test.ts`. The test named “retries a real step after one injected failure and completes” uses Cloudflare's introspector to inject ONE `save-report` error and disable retry delays, then runs the actual step and publishes. Introspector disposal removes the injection after the test. No fault switch is deployed. The injected-failure test passed in the recorded local test runs; it has not been rerun against production.

## Verification evidence

Local checks completed on 2026-12-10:

- `npm ci --ignore-scripts --no-audit --no-fund`: installed 349 packages, using the inherited locked dependencies.
- `npm test`: 15 isolated Workers-runtime suites passed, 0 failed; 151 tests in total. Includes 11 report tests, cross-tenant tests, actual pgvector, forced RLS, migration replay and three-user seed checks. The report fault-injection tests intentionally emit Miniflare timeout/error diagnostics.
- `npm run typecheck`: passed (`wrangler types` and TypeScript). TypeScript also passed after adding the signup-only bootstrap entrypoint.
- `EMBEDDER=test npm run eval:retrieval`: 10/10 answerable questions retrieved and 2/2 correct abstentions. The first invocation without test mode stopped because the private Workers AI file was absent; no remote eval was run.
- `npm run check:secrets`: zero findings. Credential-like filenames are excluded before reading.
- Wrangler `deploy --dry-run --outdir .wrangler/build --env-file ./test/local.public.vars`: bundled successfully (gzip 1498.76 KiB), exited without deployment.
- A separate disposable migration/three-user seed check passed after restricting the migration owner to NOCREATEROLE.

Remote work completed on 2026-12-11, each modifying command run only after its separate approval:

- D1 auth migration: exit 0; `0001_auth.sql`, `0002_rate_limit.sql`, `0003_tenants.sql` applied to the new `learn-mcp-step-13-auth` database.
- `npm run migrate:all`: exit 0; migrations 001–015 applied to both new Neon databases, using the validated root-branch direct endpoint.
- Company seed: exit 0 through `npm.cmd run seed -- --remote ...`. The first PowerShell `npm` invocation dropped `--remote` and stopped at argument validation before writes; the corrected `npm.cmd` invocation succeeded.
- A separate read-only D1 query confirmed shared organization `b7abf250-faed-4f51-a4cd-dcab5e8d7366` and enterprise organization `cc7b1282-b449-4f51-a886-f5afc29fe932`.
- Each separately approved demo seed: exit 0; inserted 5 customers, 1 category, 5 products, 8 orders and 8 order items for its company, in addition to the base seed.
- `npm.cmd run embed -- --remote`: exit 0; loaded 3 policy documents and 6 product vectors per company, using the new account's Workers AI.
- First remote verification found both Hyperdrive origins pooled. The learner corrected both configurations; the successful rerun below confirmed the direct origins.
- `npm run test:neon`: exit 0; **20 checks passed, 0 failed**, plus the account identity check. Both connector logins have no elevated flags or role memberships. Current databases match the routes; both real Hyperdrive origins use `ep-cool-voice-bie7g2ei.c-5.ap-southeast-1.aws.neon.tech`, the restricted connector and disabled caching. All 15 migration checksums match, and all 15 sales/staging tables have enabled and forced RLS. Each real company sees its 11 orders, foreign/demo rows are hidden, and populated demo sentinels contain 200 orders per database. Each company has 6/6 product vectors, 3 policy documents and 6 vector passages. The local deployment receipt was written at 2026-12-11T03:36:41.640Z and was about four minutes old when the deployment guard was checked.
- Single production deployment and live HTTP checks: succeeded as recorded above. No second deployment was attempted.

Authenticated Inspector/Claude/ChatGPT tool runs and screenshots remain for the learner. No Git changes were staged, committed, tagged or pushed by the agent.

## Submission checklist

- **needs me:** confirm the fork is synced, using GitHub Desktop.
- **needs me:** review, commit and push the Step 13 code. All implementation files are in this step's folder; local tests/typecheck and remote rebuild/checks passed.
- **needs me:** review the commit for secrets. The local secret-pattern scan found zero findings; private credential files and generated state are ignored, and `.dev.vars.example` contains names only.
- **done:** deployed to the new Cloudflare account; live `/mcp` returns unauthenticated 401 and its OAuth metadata returns 200.
- **done:** tenant envelope and status/approval isolation tests pass; remote forced RLS and foreign-sentinel checks pass. Repeat the authenticated cross-company scenario in the client evidence below.
- **done:** the local authority-loss test accepts approval, demotes the admin before publishing, and verifies refusal with no publication.
- **needs me:** authenticated Claude test showing start, status, approval and completion.
- **needs me:** authenticated ChatGPT custom MCP test showing the same flow.
- **needs me:** capture and commit `claude.png` and `chatgpt.png` with private information cropped out.
- **done:** NOTES.md starts with the verified live `/mcp` URL.
- **needs me:** write the three reflection lines at the end in my own words.
- **needs me:** tag `step-13-done` and push using GitHub Desktop.
- **needs me:** submit once or update the bootcamp submission form with fork URL, last completed step and live server URL.

Suggested commit message: `step-13: add tenant-safe sales report workflows with admin approval`

What I learned:
What was hard and how I got past it:
What I will learn next on my own:
