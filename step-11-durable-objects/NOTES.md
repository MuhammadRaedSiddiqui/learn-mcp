Live MCP Url: https://learn-mcp-step-11.bhairaed636.workers.dev/mcp

Deployed on 2026-12-10 with npm run deploy. Worker: learn-mcp-step-11. Version: 20648f9a-ef16-458a-acc7-c364ebfddd19. Unsigned live MCP and OAuth metadata checks passed.

## Design

The module-level createMcpHandler creates a fresh SDK server per request. Authentication verifies the token and rechecks current company membership and role before entering tenantContext. No MCP session state is stored.

USER_STATE binds the exported UserState class. Wrangler migration v1 uses new_sqlite_classes, so the namespace is SQLite-backed and supported on Workers Free. User objects are obtained exclusively with tenantObjectName(tenant()), producing org:<orgId>:user:<userId>; tool arguments cannot select identities. The inherited encoding helper escapes identity components.

Drafts reuse create_order's strict Zod schema: at most 25 distinct products and 10,000 units per product. Repeated additions combine quantities; customer and date must stay the same. Members retain order permissions; existing admin-only tools remain admin-only.

Rate limiting uses a persisted fixed 60-second window starting with the first accepted write. A storage transaction admits at most 20 write-tool calls in that window, including rejected authorized attempts. All nine write tools check it; view_draft and other reads do not. A limit error gives seconds remaining and says retrying sooner will not work. The next request after expiry resets the counter.

Every draft change resets its alarm to 24 hours later. The alarm checks the persisted timestamp before expiring the editable draft. A frozen uncertain submission becomes a recovery record rather than losing the evidence needed to avoid a duplicate.

Submission freezes a UUID draft, reserves an order ID durably, saves through the shared create_order database function outside the object, and then atomically records the result and clears the draft. A second company-scoped object, org:<orgId>:order-sequence, maintains a durable high-water mark; both order writers use it under the existing Neon company advisory lock. Reserved IDs are never reused after a rollback, so retrying an uncertain commit can look up that exact ID. Receipts contain draftId and the order result. Only one unresolved submission is allowed per user. Known invalid catalog inputs are rolled back and made editable again. No Neon schema migration is added or required.

The order-sequence object is company-scoped and is never named from tool input; its name comes from the verified tenant context.

All Step 11 order writers must continue using the allocator. Do not reset its storage, restore Neon independently of the object state, or bypass the allocator with manual inserts into reserved order IDs. Those operations would require a reconciliation plan.

When no requests arrive, Cloudflare may evict the running object and discard its JavaScript memory. Its SQLite storage keeps the draft/recovery record, receipt, allocator and rate counter; the next request reconstructs the object from that storage. A scheduled alarm can wake it without a user request.

Official references: [handler](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/), [SQLite migrations](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/), [alarms](https://developers.cloudflare.com/durable-objects/api/alarms/).

## Deployment setup

No Neon schema migration was needed or run. The D1 and KV bindings and both Hyperdrive IDs are in wrangler.jsonc. The user confirmed that BETTER_AUTH_SECRET exists and the D1 migrations are applied.

Only learn-mcp-step-11 was deployed. Secret files were not read or copied. The first sandboxed deploy attempt failed with a permission/fetch error; the same authorized command succeeded outside the sandbox.

The user verified the USER_STATE Durable Object binding in the Cloudflare dashboard (Workers & Pages > learn-mcp-step-11 > Bindings). See cloudflare-do.png.

## Known deviation: shared infrastructure with Step 10

Step 11 has its own Worker, D1 auth database, KV namespace and Durable Object namespace.

The Step 11 README calls for each step to have its own resources. Step 11 reuses Step 10's two Hyperdrive configs and Neon branch because the free-plan limit of 10 Hyperdrive configs was reached. A separate Neon branch named `step-11` was created. Nothing connects to it.

Step 10 adds one to the highest order ID in the database. Step 11 reserves IDs through the Durable Object. The two Workers could assign the same order ID within a company only if both wrote orders for the same company ID. Each step has its own sign-in database. The company IDs differed in these tests. No collision was seen.

To fix this, create two Hyperdrive configs for the Step 11 branch. Point one at the shared database and the other at the enterprise database. Disable query caching on both. Replace the two IDs in `wrangler.jsonc` and redeploy Step 11.

## Sign up, find your company ID, and seed demo data

1. Open https://learn-mcp-step-11.bhairaed636.workers.dev/sign-in in your browser.
2. Enter your name, email and a password of at least 12 characters, then click Create account. Signup creates a session and automatically creates a Personal company with you as its admin. No separate company-creation form is required for the first company. If you already signed up, use Sign in instead.
3. Find the company ID with this read-only query against Step 11's auth database. Use the row whose admin email matches your account; do not use a Step 10 company ID.

```powershell
Set-Location C:\dev\learn-mcp\step-11-durable-objects
$env:WRANGLER_LOG_PATH = "$PWD/.wrangler/logs"
$env:WRANGLER_SEND_METRICS = 'false'
npx wrangler d1 execute learn-mcp-step-11-auth --remote --env-file NUL --command "SELECT o.id AS company_id, o.name AS company_name, u.email AS admin_email FROM organization o JOIN member m ON m.organizationId = o.id JOIN user u ON u.id = m.userId WHERE m.role = 'admin' ORDER BY o.createdAt DESC;"
```

Alternatively, while signed in on the same site, open /api/auth/organization/list and take the id of your Personal company. Do not share session cookies or tokens.

4. Configure the git-ignored .env.neon-step11 yourself with these variable names (values stay private):

- NEON_OWNER_URL: direct owner connection URL for the shared database on the reused Step 10 branch.
- NEON_OWNER_URL_ENTERPRISE: direct owner connection URL for stockroom_enterprise on that same branch.
- STEP11_NEON_HOST: the matching direct *.neon.tech hostname, without a scheme or path.

Use direct, non-pooler URLs with a supported TLS sslmode (require, verify-ca or verify-full). These are migration-owner URLs, not Hyperdrive connector credentials. No NEON_CONNECTOR_PASSWORD is needed by this demo-seed command. Do not run a Neon migration or create another branch for this setup.

5. Replace YOUR_STEP11_COMPANY_ID below with the ID you found and run this yourself:

```powershell
node scripts/seed-step11-demo.mjs YOUR_STEP11_COMPANY_ID
```

The script privately reads .env.neon-step11, verifies that the company exists and routes through Step 11 D1, and inserts fictional rows for that company using the inherited learn_mcp_step_10_owner role. It does not migrate the schema. It checks existing demo rows and is safe to rerun with the same fixtures; conflicting rows cause rollback rather than overwriting data. The user ran the seed on 2026-12-10: 5 customers, 1 category, 5 products, 8 orders and 8 order items were inserted. The secret env file was deleted afterwards.

The seed creates customers and products 970001 through 970005. For the client tests below, use customer 970001 and products 970001 and 970002. Because the database branch is shared, keep the company ID correct.

## Manual MCP Inspector and ChatGPT checks

Connect to the live URL above through OAuth. Use a test company and existing customer/product IDs returned by open_order_form. With the optional demo seed, use customer 970001 and products 970001 and 970002. No practice-question answers are included.

MCP Inspector: call the following tools in order, with a separate call for each line:

```text
open_order_form {}
add_to_draft {"customerId":970001,"orderedOn":"2026-12-10","items":[{"productId":970001,"quantity":2}]}
add_to_draft {"customerId":970001,"orderedOn":"2026-12-10","items":[{"productId":970002,"quantity":1}]}
view_draft {}
submit_draft {}
submit_draft {}
view_draft {}
```

Expect two lines in the draft, one saved order, the same receipt on retry and then no editable draft. For the rate limit, repeat clear_draft {} 30 times quickly; these empty-draft clears create no orders. Expect a recoverable error after the allowance is consumed; view_draft must still work. After the stated wait, another clear_draft must succeed. If you cannot make 21 calls within a minute manually, use the unit test as the concurrency proof rather than claiming the manual pace proves the limit.

ChatGPT, separate messages:

```text
Open the order form to show my company's customer and product IDs. Do not create an order yet.
Start my draft for customer 970001 dated 2026-12-10 with 2 units of product 970001. Use add_to_draft.
Add 1 unit of product 970002 to that same draft.
Show my draft. Do not submit it yet.
Submit the draft once. Show the receipt.
Call submit_draft again to confirm it returns the same receipt, then view_draft to confirm the draft is empty.
Now make up to 60 clear_draft calls as quickly as the client permits, stopping at the first rate-limit error. Show the exact error and seconds to wait. Do not create any orders for this test. If no limit is reached because calls take longer than a minute, say the client pace did not prove the limit; do not claim a pass.
While limited, call view_draft once. After the stated waiting time, call clear_draft once more.
```

## Verification

Predeployment checks rerun on 2026-12-10: npm test passed all 119 tests in 13 isolated suites, including the complete inherited cross-tenant isolation suite, 9 UserState tests and 4 draft-tool integration tests. Historical migration-upgrade and local demo-seed checks also passed against disposable databases. npm run typecheck and the wrangler deploy dry run passed. npm run deploy succeeded for learn-mcp-step-11 only. There is no lint script in package.json. The earlier secret-pattern scan reported zero findings; secret files were excluded before reading.

Live unsigned GET /mcp and POST /mcp both returned HTTP 401, Content-Type application/json, with this exact body:

```json
{"jsonrpc":"2.0","error":{"code":-32000,"message":"missing authorization header"},"id":null}
```

The WWW-Authenticate header was:

```text
Bearer resource_metadata="https://learn-mcp-step-11.bhairaed636.workers.dev/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"
```

All three discovery URLs returned HTTP 200 JSON:

- https://learn-mcp-step-11.bhairaed636.workers.dev/.well-known/oauth-protected-resource
- https://learn-mcp-step-11.bhairaed636.workers.dev/.well-known/oauth-protected-resource/mcp
- https://learn-mcp-step-11.bhairaed636.workers.dev/.well-known/oauth-authorization-server/api/auth

The protected resource is the live /mcp URL; the authorization-server issuer is https://learn-mcp-step-11.bhairaed636.workers.dev/api/auth. Metadata exposes authorization, token and dynamic-registration endpoints under /api/auth/oauth2/ and supports PKCE S256. The user did the signed live checks below.

## Live test results

**MCP Inspector** used Streamable HTTP with OAuth. The draft grew from one line to two. `submit_draft` saved order 970009. A second `submit_draft` returned the same receipt and `draftId`. It created no second order. Then `view_draft` returned `{"draft":null}`.

`clear_draft` returned "Write-tool limit reached (20 per minute). Try again in 26 seconds. Retrying sooner will not work." While the limit was active, `view_draft` still worked. After the wait, `clear_draft` succeeded.

**ChatGPT** built the draft over several messages and submitted it as order 970010. See chatgpt.png for the draft and receipt. In a separate test with MCP Inspector, the user reported that ChatGPT received the server's rate-limit error with "Try again in 28 seconds."

**Claude** built the draft over several messages and submitted it as order 970011. A repeat submission returned the same receipt. Claude also showed the rate-limit error. See claude.png.

The counter belongs to the signed-in user and company. MCP Inspector, Claude and ChatGPT share it when they use the same account and company. ChatGPT alone made 60 calls in 3 minutes 51 seconds, about 15 calls per minute. It did not hit the limit on its own. The error appeared when ChatGPT and Inspector calls counted toward the same limit in the same minute.

## Diff review

All work is inside step-11-durable-objects. Review the new state class, allocator and recovery assumptions, all write-tool rate checks, permissions, SQLite migration, configured resource IDs and deployment guard. Historical Neon migration files were copied byte-for-byte. The existing isolation tool matrix was expanded to include all four new tools; its assertions remain intact. Confirm secret files and generated output remain ignored, and fill in your own reflections only after your manual tests.

## Reflection

- What I learned: A Durable Object per user can safely hold a draft order and a write limit between calls, while the MCP server itself stays stateless.
- What was hard and how I got past it: A retry could have saved the same order twice, so the order ID is now reserved before saving and reused on retry.
- What I will learn on my own next: How to safely fix things if Neon is restored but the Durable Object's order ID counter is left as it was.
