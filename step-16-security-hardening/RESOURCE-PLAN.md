# Step 16 resource and migration approval plan

Status: proposed only. Do not execute the mutations below before STOP 3 approval.
All names belong to Step 16. No existing Worker, queue, database, Hyperdrive,
namespace, branch or role from Step 15 or earlier will be changed or deleted.

## Approved-account boundary

Cloudflare throwaway account: `be733d0f846d36991583f667e05faa05`.
Read-only preflight found 3 D1 databases on 2026-12-13, so a fourth database fits
within the documented free-plan count. Each mutating Cloudflare script checks
that the logged-in account matches this ID.

Neon project: `learn-mcp-2` (`shy-tree-03096015`).
Parent: finished Step 15 branch `br-blue-brook-bivbmf26`.
New branch: `step-16`. The parent is read only during verification/cloning.

## Cloudflare creations and configuration

| Resource | Exact name/binding | Mutation |
| --- | --- | --- |
| Worker | `learn-mcp-step-16` | Create/publish Step 16 code with Streamable HTTP `/mcp`. Expected origin is `https://learn-mcp-step-16.gfxposting.workers.dev`. |
| D1 | `learn-mcp-step-16-auth` / `AUTH_DB` | Create empty sign-in database; apply auth migrations 0001, 0002 and 0003. Never share Step 15's D1 database. |
| KV | `learn-mcp-step-16-tenants` / `TENANT_KV` | Create a new namespace for company settings cache. |
| Hyperdrive shared | `learn-mcp-step-16-shared` / `HYPERDRIVE` | Create a config for new branch `neondb`, using the Step 16 connector role, with query caching disabled. |
| Hyperdrive enterprise | `learn-mcp-step-16-enterprise` / `HYPERDRIVE_ENTERPRISE` | Create a config for new branch `stockroom_enterprise`, same Step 16 connector role, query caching disabled. |
| Queue | `learn-mcp-step-16-order-imports` / `ORDER_IMPORTS` | Create the new import queue and attach only the Step 16 consumer. |
| Queue/DLQ | `learn-mcp-step-16-order-imports-dlq` | Create a separate import dead-letter queue and Step 16 refusal-bookkeeping consumer. |
| Queue | `learn-mcp-step-16-events` / `EVENTS` | Create the new event handoff queue and attach only the Step 16 consumer. |
| Queue/DLQ | `learn-mcp-step-16-events-dlq` | Create the event dead-letter queue; retain exhausted deliveries for operator inspection. |
| Workflow | `learn-mcp-step-16-generate-sales-report` / `SALES_REPORT` | Create the Workflow on Worker deployment, class `GenerateSalesReport`. |
| Durable Objects | `USER_STATE` / `UserState`; `COMPANY_EVENTS` / `CompanyEvents` | Create this Worker's independent SQLite namespaces through migrations `v1` and `v2`. Objects instantiate on demand; no old namespace is reused. |
| Native rate-limit namespace | ID `16161213`, binding `MCP_RATE_LIMIT` | Configure 120 requests per minute. If this account cannot use the binding, deploy the already-tested strict DO fallback without the native binding; no paid-plan upgrade is authorized. |
| Workers AI | Binding `AI` | Bind the existing platform service to this Worker. No new external API key or model resource is created. Uses the account's normal quotas. |
| Cron | `* * * * *` | Enable the Step 16 outbox dispatch schedule on this Worker only. |
| Secrets | `BETTER_AUTH_SECRET`, `REQUEST_STATE_HMAC_KEY` | User uploads these interactively after the Worker exists. The agent never runs secret-put commands or reads their values. No additional deployment secret is planned. |

## Neon creations and migrations

1. Create branch `step-16` from the exact Step 15 parent above, with its read/write
   compute endpoint. Keep inherited `neondb` and `stockroom_enterprise`; do not
   create a new project or change the parent endpoint/databases.
2. In the **new branch only**, run `db/migrate-roles.sql` as the branch's migration
   administrator. Create `learn_mcp_step_16_owner` (NOLOGIN, non-bypass),
   `learn_mcp_step_16_connector` (LOGIN, non-bypass), and
   `learn_mcp_step_16_outbox` (NOLOGIN, restricted service role). Set only the new
   connector's password from the user-supplied private migration settings.
3. Run `db/bootstrap-owner.sql` in both cloned databases. Transfer relevant schemas
   and business tables to the new non-bypass migration owner and grant migration
   ledger access. This transfer occurs only in `step-16`.
4. Preserve all 18 inherited migration files/checksums. Apply only the outstanding
   additive migrations in both databases:
   * `019_step_16_connector.sql`: Step 16 connector grants and revoke Step 15
     connector access **inside the clone only**.
   * `020_security_outbox.sql`: add `sales.event_outbox.refused_reason` and grant
     the outbox service only SELECT and delivery-bookkeeping column UPDATE.
5. Run read-only verification of checksums, privileges, forced RLS, both routing
   bindings and public endpoint IDs. Store the verification receipt inside this
   step's ignored `.wrangler` folder for the deployment guard.

## Demo data and live checks

The new D1 database has no inherited user accounts. The user signs up three
throwaway test identities through this Worker's auth page (shared admin, shared
member, enterprise admin); passwords are never collected by the agent. With
those email identifiers, the approved seed scripts create/route the two demo
companies and add repeatable company-scoped sales rows in the **new branch only**.
No existing conflicting row is overwritten by the seed scripts. This plan also
authorizes a bounded Step 16-only injected customer-label fixture for the manual
security demo, with its original label restored afterward if a live mutation is
used. The automated injection proof already uses disposable offline owner seeds.

Protected `/mcp` returns 401 without a token; authenticated discovery and normal
reads must succeed, narrow-token writes and cross-company IDs must be refused,
and destructive actions must return confirmation before writing. Verify ordinary
reads and refusal in Inspector and the connected clients. NOTES.md starts with
the live `/mcp` URL only after deployment; screenshots/reflection stay with the user.

## Manual credentials after creation

The new branch hostname does not exist before creation. Once it is created, the
user privately fills `.env.neon-step16` with `NEON_OWNER_URL`,
`NEON_OWNER_URL_ENTERPRISE`, `NEON_CONNECTOR_PASSWORD` and `STEP16_NEON_HOST`.
The host must be the new branch endpoint; databases must be `/neondb` and
`/stockroom_enterprise`. The user supplies a fresh connector password. Migration
scripts consume this file without printing it; the agent never opens it. If that
preparation is needed, stop at STOP 2 again before the approved migration proceeds.

After the Worker exists, the user runs these exact commands from this step:

```powershell
npx wrangler secret put BETTER_AUTH_SECRET --name learn-mcp-step-16 --env-file .\test\local.public.vars
npx wrangler secret put REQUEST_STATE_HMAC_KEY --name learn-mcp-step-16 --env-file .\test\local.public.vars
```

Secret updates can publish a version, so these are covered by the deployment
approval and are always run by the user. The agent waits for confirmation of
completion without inspecting values.

## Explicit exclusions

No resource deletion, old-step migration/deployment, production account, paid-plan
upgrade, git commit/push/tag, pull request or Codex Cloud task is part of this plan.
Unexpected resource-name collisions or a different account/project stop execution
for review rather than adopting or changing the existing resource.
