# Step 14: new-account setup

Target Cloudflare account: `be733d0f846d36991583f667e05faa05`.
Target Neon project: `learn-mcp-2`, its existing root branch only.
Live origin to deploy: `https://learn-mcp-step-14.gfxposting.workers.dev`.
No old resource may be used. No branch clone is needed. Never paste credentials into chat.

## Manual setup sheet

1. Neon Console → learn-mcp-2 → root branch → Databases. Keep `neondb` and add `stockroom_enterprise`, owned by the existing administrative role.
2. In SQL Editor on that root branch, create the connector and owner once. Replace the password privately:

```sql
CREATE ROLE learn_mcp_step_14_connector LOGIN PASSWORD '<NEW_RANDOM_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE learn_mcp_step_14_owner NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
DO $grant_owner$
BEGIN
  EXECUTE format('GRANT learn_mcp_step_14_owner TO %I', current_user);
END
$grant_owner$;
```

3. Run separately in `neondb` and `stockroom_enterprise`:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO learn_mcp_step_14_connector',current_database());
  EXECUTE format('GRANT CREATE ON DATABASE %I TO learn_mcp_step_14_owner',current_database());
END
$database_grants$;
```

4. Record the new project's public project ID, root-branch ID and direct endpoint hostname in `resource-targets.json`. These are identity checks, not credentials. Confirm them in the Neon console, not from an older step's config. The migration URL hostname must match this public target AND `STEP14_NEON_HOST`.
5. From this folder, set the account and run `whoami` before EACH modifying command below. Stop unless it reports only the intended account. Ask for approval before agent-executed resource creation; these commands are for the user's manual setup.

```powershell
$env:CLOUDFLARE_ACCOUNT_ID = 'be733d0f846d36991583f667e05faa05'
npx wrangler whoami
npx wrangler d1 create learn-mcp-step-14-auth
npx wrangler whoami
npx wrangler kv namespace create learn-mcp-step-14-tenant-kv
npx wrangler whoami
npx wrangler queues create learn-mcp-step-14-order-imports
npx wrangler whoami
npx wrangler queues create learn-mcp-step-14-order-imports-dlq
```

6. Put new D1/KV IDs in `wrangler.jsonc`. Create both Hyperdrives manually with the restricted connector login, never the owner/admin:

```powershell
npx wrangler whoami
npx wrangler hyperdrive create learn-mcp-step-14-shared --connection-string '<NEW_ROOT_NEONDB_CONNECTOR_URL>' --caching-disabled --sslmode require --update-config=false
npx wrangler whoami
npx wrangler hyperdrive create learn-mcp-step-14-enterprise --connection-string '<NEW_ROOT_ENTERPRISE_CONNECTOR_URL>' --caching-disabled --sslmode require --update-config=false
```

Save their public IDs under `HYPERDRIVE` and `HYPERDRIVE_ENTERPRISE`. Worker, Durable Object namespace and Workflow are created at the final approved deployment.

7. Privately create `.env.neon-step14` with `NEON_OWNER_URL`, `NEON_OWNER_URL_ENTERPRISE`, `NEON_CONNECTOR_PASSWORD`, and `STEP14_NEON_HOST`. URLs use the NEW root endpoint, direct connection, respective database name and TLS. The owner URLs are administrative migration credentials; the scripts assume the restricted owner for business migrations. Credentials are never displayed. Password-setting is manual; the remote migrator refuses to create a missing connector.
8. Privately create `.dev.vars` from `.dev.vars.example`: new `BETTER_AUTH_SECRET` plus both Hyperdrive local connector URLs. No old secrets are copied. The deployed Worker uses Hyperdrive, not connection-string secrets.
9. Cloudflare → My Profile → API Tokens → Create Token → Custom token: Account / Workers AI / Edit, restricted to the NEW account. Create `.env.workers-ai` with `WORKERS_AI_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set to the new account ID. The loader rejects any other account. This token is script-only; the Worker uses `AI`.

## Approved remote rebuild and signup order

No remote SQL is authorized by the existence of these instructions. Request approval for the following concrete commands after the user confirms setup is ready:

```powershell
npm run db:migrate:remote-auth
npm run migrate:all
```

The auth command runs `whoami`, then applies `0001_auth.sql`, `0002_rate_limit.sql`, `0003_tenants.sql` ONLY to the new D1. The Neon runner applies historical migrations 001–014 (including 003/004 DROP cleanup), then 015 reports, to both NEW databases. It preserves historical file checksums; only historical GRANT role targets are routed to the Step 14 connector, following the inherited runner pattern. No earlier-step roles are created. Schema migrations, roles, grants, vector indexes and normal seed/embedding behavior are retained.

After approved auth migration, use `npm run dev:bootstrap` to run code locally with the new REMOTE D1. Starting this is approval-gated because remote bindings create a development connection and signup writes to D1. No preliminary production deploy is required. Open `http://localhost:8787/sign-in` and privately create three accounts with passwords of at least 12 characters. Use distinct email addresses in this order:

1. Shared admin.
2. Shared member.
3. Enterprise admin.

Then stop the bootstrap server. After approval for its D1/Neon writes, run:

```powershell
npm run seed -- --remote '<SHARED_ADMIN_EMAIL>' '<SHARED_MEMBER_EMAIL>' '<ENTERPRISE_ADMIN_EMAIL>'
node scripts/seed-step14-demo.mjs '<NEW_SHARED_ORGANIZATION_ID>'
node scripts/seed-step14-demo.mjs '<NEW_ENTERPRISE_ORGANIZATION_ID>'
npm run embed -- --remote
npm run test:neon
```

The seed resolves NEW D1 user IDs by those emails. It adopts admins' personal companies where possible, preserving the organization IDs; slugs become `stockroom-shared` and `stockroom-enterprise`. The shared member joins only the shared company. The enterprise admin belongs to the dedicated company. Routing is `shared/HYPERDRIVE` and `enterprise/HYPERDRIVE_ENTERPRISE`. Neon `org_id` matches D1 `organization.id` exactly; report `user_id` matches the real starter's D1 `user.id`.

The base seed adds products/customers 701 (shared) and 801 (enterprise) with three orders each. The later demo seed adds five products/customers and eight orders per company, IDs starting at 970001. It is repeatable and rejects collisions. The embedding loader loads three policy documents per company and all product vectors using `@cf/baai/bge-m3` (1024 dimensions). HNSW indexes come from migration 009. Run embeddings again after later product-description/policy changes.

`npm test` uses disposable databases only, including fixture cleanup and fault drills. `npm run test:neon` is a SEPARATE read-only SQL/metadata check on the new remote setup: connector privileges, current database, real Hyperdrive origins, migration ledger, all RLS tables, seeded tenants, foreign sentinels and embeddings. A successful run writes a target-bound timestamped deployment receipt. These checks MUST pass before deployment.

## Deployment handoff

Set the one required Worker secret yourself only when the agent reaches handoff:

```powershell
npx wrangler whoami
npx wrangler secret put BETTER_AUTH_SECRET --name learn-mcp-step-14 --env-file ./test/local.public.vars
```

Secret names: `BETTER_AUTH_SECRET`. No Neon URLs or Workers AI token are Worker secrets. Fresh D1 stores new OAuth clients and keys; old OAuth sessions are not migrated. Production base URL, trusted origin and MCP resource use `https://learn-mcp-step-14.gfxposting.workers.dev`. Client redirects remain explicitly allowlisted for Claude, ChatGPT and loopback Inspector.

After local checks AND remote checks pass, wait for the user's `ready` before ONE `npm run deploy`. Its guard checks resource IDs and a recent remote-check receipt; its wrapper checks `whoami` immediately before Wrangler deploy. Verify `/mcp` returns unauthenticated HTTP 401 with OAuth metadata, then verify the metadata document. Actual authenticated client evidence still requires the user's sign-in and screenshots.
