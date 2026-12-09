# Tenant isolation for Stockroom

| Model | Isolation | Cost | Migrations | Noisy neighbours | Backups and restore | Compliance |
| --- | --- | --- | --- | --- | --- | --- |
| Shared schema with RLS | One schema and a row policy per table | Lowest operating overhead | Apply each change once | Companies share compute and locks | Tenant-only restores need a filtered export or a restore to a separate branch | Evidence depends on policy and role checks |
| Schema per tenant | Schema grants separate tables inside one database | More objects and maintenance on the same compute | Apply changes to every schema and check for drift | Database resources are still shared | Schema dumps are possible. Shared references can complicate restores | A schema boundary can support some controls |
| Database per tenant | Separate database and connection binding | More routing and per-database maintenance | Run the same migration ledger for each database | A database on the same Neon branch still shares compute | Database-level logical dumps and restores are simpler. Branch recovery can cover both databases | Supports a dedicated database requirement. Separate compute, region or project requirements need additional provisioning |

Use shared schema with forced RLS for most companies. Route the enterprise company to `stockroom_enterprise` on the same Neon branch and keep the same RLS policies there. Apply the same numbered Postgres migrations to both databases. [Neon multitenancy guide](https://neon.com/docs/guides/multitenancy) · [The three isolation models](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/)

## Where company context is used

- **Connection and OAuth.** The verified access token binds one company to one user. The Worker checks membership, current role and routing tier in D1 at the start of each MCP request. Reconnecting can issue a token for another company after the picker checks membership.
- **Sales and settings tools.** Schema, comparisons, summaries, order reads and writes, and settings use the request's routed PostgreSQL transaction. RLS scopes business rows, including the staging rows used by comparisons.
- **Directory and member tools.** Company discovery only looks up the signed-in user's memberships. Member listing, invitations and removal use the selected company and current admin role. Browser invitation acceptance uses the signed-in invitee and the invitation's stored company.
- **Resources and prompts.** The copied sales server has no registered resources or prompts, including note URIs. MCP requests for these methods still go through the same tenant gate before dispatch.
- **KV.** Company settings use `tenantKey(ctx, "settings")`. Cache entries are time-limited and invalidated after writes. Workers KV propagation can briefly expose an earlier settings version to the same company.
- **Logs.** Database logs carry the tenant key and request ID, with binding and database name for routing checks. Driver error messages, URLs, credentials, invite links, and business rows stay out of those logs.

The auth directory and tenant routing table live in D1. D1's organization ID is the business `org_id` in either database. The binding is selected from two known tier and binding pairs. Both bindings must have query caching disabled.

## Invitations

The server sends no invitation or verification email. An admin shares the invitation link privately. Acceptance requires a browser session whose existing verified email matches the pending invitation. A password sign-up by itself leaves the email unverified. The invitation cannot verify it.

## Test results

`npm test` passed **78 tests across seven files**. It created two temporary loopback PostgreSQL databases, applied the same seven migrations to both, and used the Step 07 connector role in the Workers runtime. Each database contained a foreign fixture. An orders query with no `WHERE` clause still returned only the requesting company's rows. The suite checked all 13 tool schemas, both routes, guessed sales IDs and note or resource URIs, prompt access, KV scoping and invalidation, an unauthorized company switch, demotion, immediate removal, and invitation acceptance with a verified matching email.

The seed ran twice against local SQLite and PostgreSQL fixtures. Both runs kept the same D1 organization IDs, six memberships across five users, and three orders in each company's database. `npm run typecheck` passed.

On December 9, 2026 the operator reported a successful Cloudflare deployment and seed for both companies. The live `/mcp` endpoint returned the expected HTTP 401 OAuth challenge without credentials. Its protected-resource metadata identified the live resource and the `mcp:tools` scope. Signed-in MCP Inspector and ChatGPT tests and live database routing logs are pending.

The seed adopts each admin's existing personal company when present and keeps its D1 ID. Otherwise it creates the company in D1 and reads its stored ID. The seed prints the resulting IDs for `stockroom-shared` and `stockroom-enterprise`. The other users' existing personal companies are left intact.
