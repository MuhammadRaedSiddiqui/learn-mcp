# Architecture boundaries

These rules were decided by the learner for Step 17. Do not change a rule and
the application code it governs in the same change. Report existing violations
and decide whether to change the rule or make a separate code change.

Application TypeScript files are flat under `src/`. Its `skills/` subtree holds
Markdown skills. Browser widget code lives in `widgets/`; `src/widgets.ts`
registers the widget resources. Boundaries therefore use file names, not invented
tools or database folders.

## R1: Business database transactions and tenant setting

Only `src/postgres.ts` may import `pg` at runtime, construct a Postgres Client or Pool, open
a business database transaction, or set `app.tenant_id`. Other source modules
use its exported `forTenant()` helper. Whole-statement `import type { ... } from
"pg"` imports are allowed: types are erased, cannot open a connection, and
callers receive their client from `forTenant()`. The inline `import { type Client }
from "pg"` form is deliberately not allowed. Runtime imports, require and dynamic
imports are forbidden outside `postgres.ts`. Search for `pg` imports, `new Client`/`new Pool`, `BEGIN`, and
`set_config('app.tenant_id', ...)` outside that file.

This rule covers files under `src/`. Tests, migrations and seed scripts are
outside it. Auth's D1 database and Durable Object storage are separate.

## R2: Tenant-scoped keys and object names

Only `src/tenant.ts` builds tenant-scoped KV keys and Durable Object names.
Call `tenantKey()` for company scope, or `tenantObjectName()` for user scope.
Callers may supply suffixes such as `settings`, `events` and `order-sequence`.
They must not construct tenant prefixes themselves.

Under `src/`, KV get/put/delete/list calls and Durable Object idFromName/getByName
calls must receive a helper call, or an identifier assigned directly from one of
those helpers in the same file. No further variable provenance is followed.
Durable Object internal storage keys are separate from the object's name.
Tests, migrations and seed scripts are outside this rule.

## R3: Reading credentials from env

Only `src/postgres.ts` may read a Hyperdrive binding's `connectionString`, with
one named exception:

**Password redaction exception — `src/tool-security.ts`:** it may read
`HYPERDRIVE.connectionString` and `HYPERDRIVE_ENTERPRISE.connectionString` only
to extract their passwords for tool-result redaction. It must not connect to
the database or use those credentials for another purpose. The search allows
that exact file; reviewing the purpose and the binding names remains manual.

Named secrets have this existing, explicit file-and-secret allowlist. Adding a
reader or another named secret requires a separate rule decision.

| File | Secret | Reason |
| --- | --- | --- |
| `src/bootstrap.ts` | `BETTER_AUTH_SECRET` | Construct Better Auth for the local bootstrap route. |
| `src/index.ts` | `BETTER_AUTH_SECRET` | Construct Better Auth for incoming requests. |
| `src/company-tools.ts` | `BETTER_AUTH_SECRET` | Construct Better Auth and obtain its adapter context for membership administration. |
| `src/event-store.ts` | `BETTER_AUTH_SECRET` | Sign company-bound event cursors. |
| `src/confirmation.ts` | `REQUEST_STATE_HMAC_KEY` | Seal and verify confirmation request state. |
| `src/tool-security.ts` | `BETTER_AUTH_SECRET`, `REQUEST_STATE_HMAC_KEY` | Redact credentials from tool results. |

`BETTER_AUTH_URL` is public configuration, not a secret. `src/auth.ts` receives
its secret as a function argument; it does not read a named env secret itself.
The search recognizes literal env property names containing SECRET, TOKEN, KEY,
PASSWORD or CREDENTIAL. Computed names and aliases need review.

## R4: Imports at the tool and widget boundary

Files named `*-tools.ts` under `src/`, `src/widgets.ts`, any other source file
whose basename contains `widget`, and browser code under `widgets/` may not
import `pg` at runtime. Whole-statement `import type` from `pg` or
`src/postgres.ts` is allowed for erased types. Their only permitted runtime
import from `src/postgres.ts` is the named export `forTenant`. Runtime default,
namespace, re-export and dynamic imports from that module are forbidden at this
boundary, as is the inline `import { type X }` form. Other internal helper modules may be
imported; this rule does not invent a new folder layout.

## R5: Tool inputs never select the caller or tenant

Every tool input schema forbids properties named `orgId`, `org_id`,
`organizationId`, `companyId`, `tenantId`, `userId` or `user_id`, including inside
nested objects, arrays and schema alternatives. `customerId` and `orderId` are
business identifiers and remain allowed. Caller/company identity comes from
verified server context. Membership tools accept the target person's email,
not a caller or tenant ID.

The check recursively walks only each tool's input schema in
`evals/tools-snapshot.json`, including properties, items, anyOf, oneOf, allOf and
definitions. It does not check outputs, resources or prompts. It relies on a
current snapshot; the real tools/list snapshot test enforces that separately.

## Running the check and its limits

From this step, run `bash scripts/check-architecture.sh` in Windows Git Bash or
Linux CI, with Node on PATH. The script resolves its root independently of the
caller's working directory and needs no secrets or cloud access. It reports
rule, file and line; schema failures also name the tool and JSON path. Missing
required folders/files, empty source sets, malformed/empty snapshots and search
errors fail the command. A failing baseline is not permission to alter source.

The source checks are text searches, not a TypeScript parser or a security proof.
Comments/strings can produce false positives; aliases, computed access, indirect
imports, split strings, scope shadowing, reassignment and arbitrary tenant-prefix
construction can escape them. A same-file helper assignment is recognized, but
its provenance is not followed further. Review and tenant-isolation tests remain
necessary. `.github/workflows/step-17.yml` runs the command on Linux for pushes
affecting this step or the workflow itself, after dependency installation,
typecheck and the full local test harness. That harness includes two-user and
cross-tenant isolation suites and uses disposable PGlite databases and emulated
Worker bindings. No GitHub secrets, deployments or Claude API evals are needed.
