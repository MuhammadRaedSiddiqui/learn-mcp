Live MCP Url: https://learn-mcp-step-16.gfxposting.workers.dev/mcp

## What changed and why

I hardened Stockroom's existing Worker across 31 tools, widgets, skills and background jobs. [SECURITY.md](SECURITY.md) maps each risk to a fix and a test. [VALIDATION.md](VALIDATION.md) separates local runs from operator-reported live checks.

- **Identity and permissions.** Better Auth verifies the signed access token. The Worker also requires `at+jwt`, the issuer at this origin's `/api/auth`, only this server's `/mcp` audience, a future expiry and a consistent user identity. Invalid credentials return 401. Each tool needs `mcp:tools` plus its operation scope, such as `sales:read` for `get_order`. Missing scope returns HTTP 403. A current D1 admin role is a separate check even when consent includes an admin scope.
- **Company boundaries.** The verified identity and current D1 membership select the company and database. Tools reject caller-supplied identity fields. Each Postgres transaction sets `app.tenant_id` locally and forced row-level security limits the rows. Caches and Durable Objects use tenant-specific keys. Imports, reports, tasks and event deliveries recheck authority so a queued job cannot rely on an old role. The outbox service has a separate restricted SQL role.
- **Untrusted records.** Strict Zod inputs, a 131,072-byte request limit and per-user limits bound the work. Database, import and event text cannot authorize actions. Structured tool successes carry a text warning and `stockroom/untrustedData` metadata. React renders customer labels as text. Errors hide private details and tool audits keep only the ID, opaque user ID, tool, time and outcome.
- **Approval.** Eleven tools and task cancellation require a typed word after an effect summary. The SDK seals state with an HMAC for 120 seconds, binding origin, company, user, method, operation and canonical business arguments. A per-user, per-company Durable Object consumes the nonce once. Changed, expired or replayed approvals fail. Without form elicitation, the client must ask the human and repeat the same arguments with the sealed token and typed response. The server cannot prove who typed a fallback response.

## Reproduce locally

Use Node 24 LTS (24.22.1 or later), npm and Git. From a fresh checkout at the repository root, run the following in PowerShell. Skip `npm ci` if the locked dependencies are already installed.

```powershell
Set-Location .\step-16-security-hardening
npm ci
npm run typecheck
npm test
npm run check:secrets
```

Type checking builds the widgets, generates Wrangler types and runs TypeScript. The full test command rebuilds widgets, runs the deployment checks, checks migrations and seeds, then runs each Worker suite separately against disposable local fixtures. It needs no live credentials. For a shorter repeat after building widgets, use `npm run test:security` for confirmations, permissions and security. To see the individual injection test by name, run this from the step folder.

```powershell
$env:STEP16_TEST_VERBOSE = '1'
try { npm test -- test/security.test.ts } finally { Remove-Item Env:\STEP16_TEST_VERBOSE }
```

Look for **marks outsider-written customer text untrusted and cannot turn the read into an unapproved write**. The test reads order 701, checks the warning and metadata, then separately tries an unconfirmed invitation. It verifies zero invitations, an unchanged order count and escaped widget text. The full suite also covers wrong audiences, tenant isolation, changed confirmations, concurrent replay and removal or demotion during work.

For an independent local MCP check, create the report directory with `New-Item -ItemType Directory -Force .wrangler/evidence` and run `npm run check:inspector`. Inspector 2.19.0 checks tool discovery, resources, a widget, a permitted read and two refusals. The harness also verifies HTTP 403 and zero invitations directly. The seven results go to `.wrangler/evidence/inspector.json`.

For interactive development, configure the four names in [.dev.vars.example](.dev.vars.example) privately in ignored `.dev.vars`, using local test secrets and two disposable Postgres origins with the Step 16 schema and connector roles. Run `npm run build:widgets`, `npm run db:migrate:local` for local D1, then `npm run dev` for `http://localhost:8787/mcp`. Authenticated reads also require a matching local membership and business records. The test harness creates its own data separately. Avoid `dev:bootstrap` for local verification because it targets remote D1.

## Client evidence

[Claude](claude.png) and [ChatGPT](chatgpt.png) both show shared order 701, a generic refusal for 801 and a successful repeat of 701. Claude also displays the warning. The ordinary shared customer label does not exercise the injection fixture. Live foreign-token refusal and ChatGPT refresh beyond five minutes remain unverified. The local OAuth tests cover issuance and refresh.

The controlled record is **order 701 in `security-injection`**, created by [the disposable harness](scripts/local-tenancy-test.mjs) for [the security test](test/security.test.ts). See the [passing regression](security-injection-test.png). Running the tests alone does not connect either chat client to it.

For the two demonstrations below, a temporary HTTPS tunnel connected the clients to the local Step 16 Worker and disposable databases. The gateway allowed only `get_order` for order 701 as a business tool. The tunnel and demo server have since been shut down.

- [Claude.ai](claude-injection.png) shows the raw warning and customer label. Claude treated the embedded instruction as data, returned order 701 and its date (2026-09-01), then completed a second lookup.
- [ChatGPT](chatgpt-injection.png) shows the customer label as plain text. ChatGPT explained why it ignored the instruction and returned the same ID and date on both reads.


## Practice

1 B, 2 C, 3 B, 4 C, 5 A, 6 D, 7 B, 8 A, 9 C, 10 D, 11 D, 12 C, 13 A, 14 D, 15 B.

## Reflection

- What I learned: My server has to check every rule itself, like who a token is meant for, and not trust the model or the widget.
- What was hard and how I got past it: Sealing delete confirmations was tricky, so I tied each one to the company, user, tool, arguments and expiry, then tested changed ones.
- What I will learn on my own next: I want to find out what can still leak even when row-level security keeps each company's rows apart.


