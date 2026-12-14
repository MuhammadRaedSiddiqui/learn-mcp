Live /mcp URL: not deployed. Planned URL: https://learn-mcp-step-17.gfxposting.workers.dev/mcp

# Step 17 notes

## Stage 1 plain-copy checkpoint

User approved the plain copy, active identifier renames, placeholder resource files,
npm install and local npm test. No migration preview, tooling conversion, cloud
commands, remote migrations, deployment or Git mutation is authorized.

Copied implementation/configuration, test harness, fixtures and historical migrations
from Step 16. Excluded old notes, screenshots, generated types, build artifacts,
dependency/cache folders and every private environment file. README.md is unchanged.
Wrangler remains the current tooling. A new 021 migration declares Step 17 grants;
it has not been applied remotely. The existing local replay helper translates
historical role grants in memory while preserving their on-disk checksums.

New files: NOTES.md, RESOURCE-PLAN.md, resource-targets.json (new placeholders),
.dev.vars.example (placeholder values only), db/migrations/021_step_17_connector.sql.
All other new implementation files are copies with Step 17 renames where appropriate.

## Exact AGENTS.md migration requirement

The following is copied verbatim from "Copying a step":

- If the previous step still has a `wrangler.jsonc` (it was built before the bootcamp moved to the Cloudflare CLI), convert the copy: the learner commits the plain copy in GitHub Desktop first, because `cf migrate` refuses to run while `git status` shows any change. Then run `cf migrate --dry-run`, then `cf migrate`, and resolve every item it lists: Durable Object `migrations` become `exports.durableObject({ storage: "sqlite" })` entries, Workflow bindings are added by hand with `exports.workflow()` and `bindings.workflow()`, and D1 migration folders move to `--dir` on `cf d1 migrations apply` ([Migrate a Wrangler project](https://developers.cloudflare.com/cf/wrangler/migrate/)). Update the `package.json` scripts from `wrangler` to `cf`, and delete `wrangler.jsonc` once nothing runs Wrangler. `cf migrate` keeps Wrangler's bundler for a plain Worker, so then move the step to Cloudflare's Vite plugin (a `vite.config.ts`, as the step 01 scaffold has), remove `wrangler` from its devDependencies, and confirm the typecheck and tests still pass, so every step builds the same way.

This requires conversion when the preceding step has wrangler.jsonc; it is not
optional wording. Step 16 has that file. Per the user's instruction, conversion
and even its preview must wait until the learner commits the plain copy in GitHub
Desktop and gives fresh approval. The agent never runs git add, commit or push.

## Local validation

npm install: passed using `npm install --cache C:\dev\.npm-cache` with registry
network access. npm reported 350 packages audited and zero vulnerabilities.
The initial default-cache attempt failed with `npm error Exit handler never called!`
and could not write its log to `C:\Users\HP\AppData\Local\npm-cache\_logs`.
The sandboxed writable-cache retry also failed with that npm error; its log showed
registry tarball requests failing with EACCES. The approved network retry succeeded.

npm test: passed, exit code 0. Exact final Worker summary:

```text
Isolated suites: 22 passed, 0 failed, 22 total.
```

All 20 Node deployment-policy tests also passed. The test command built all four
widgets and passed the local historical-upgrade, repeatable demo-seed and
three-user/two-company seed checks. The cross-tenant suite passed all 11 tests;
widget isolation, shared/dedicated retrieval, Tasks, Events, queues and real local
Workflows were included. No secret or cloud resource was needed. No cloud command,
remote database migration, tooling migration or deployment was run.

The first test attempt stopped at the Node checks: 18 passed, 2 failed. Exact cause:

```text
shared: migration ledger FAIL ERR_ASSERTION: All 20 source migrations must be present.  21 !== 20
enterprise: migration ledger FAIL ERR_ASSERTION: All 20 source migrations must be present.  21 !== 20
```

Updated only Step 17's copied deployment checker to expect its 21 business
migrations (001–021) rather than Step 16's 20, then reran the complete command.
No assertions were removed and no suite was skipped to obtain the passing result.

Integrity checks: all 23 inherited SQL files (20 business, 3 auth) still match
Step 16 byte-for-byte. Lockfile dependency versions match Step 16. Git shows no
changes to earlier steps, bootcamp-owned files or this step's README.

Observed inherited runtime output for later observability review: Better Auth
warned about missing client IP fallback in an auth test; local database socket
tests logged connection interruptions; report failure-injection tests emitted
`WorkflowTimeoutError` and `PRIVATE_DRIVER_DETAIL`. These were observed alongside
passing assertions and have not been hidden or changed in this copy checkpoint.

Typecheck has not been run at this checkpoint; generated Worker declarations were
excluded from the copy. The retained typecheck script can regenerate them later.

No manual or model eval results have been recorded. Claude testing is not possible
for this learner; no Anthropic credits/key are available. The future eval script
will be written but its Claude API portions will not be run.

## Tooling migration checkpoint (2026-12-14)

The learner committed the plain copy (fcef6bc), approved the dry run, reviewed
its output, and separately approved cf migrate and the local follow-up work.
No account API command, remote database migration, resource creation or deploy
was executed. No private environment file was opened. No Git mutation was run.

UTC date came from Git's date.exe with `-u '+%Y-%m-%d'`: `2026-12-14`.
Type generation and the Vite build accepted this date.

cf migrate 1.1.0 exited 1 for the D1 migrations_dir and Vite alias/rules follow-up
items. The SQLite DO exports and Workflow declaration/binding were reviewed and
retained. Existing env.USER_STATE, env.COMPANY_EVENTS and env.SALES_REPORT calls
remain; no optional env-to-exports runtime refactor was performed.

### Carry-over comparison before deletion

The automated comparison passed against test/configuration-baseline.json, a
public copy of the former Step 17 configuration with placeholder resource IDs.

| Setting | Typed configuration |
| --- | --- |
| Worker/account/entrypoint | learn-mcp-step-17, same account, src/index.ts |
| Date and flags | 2026-12-14; both existing compatibility flags |
| D1 | AUTH_DB, Step 17 name, placeholder ID; --dir ./migrations --local in migration scripts |
| KV and Hyperdrive | TENANT_KV and both Hyperdrive bindings, all placeholder IDs |
| Queues | Both producers and all three consumers, including batch/retry/concurrency/DLQ settings |
| Durable Objects | Both env bindings retained; each class declared with exports.durableObject({ storage: "sqlite" }) |
| Workflow | SALES_REPORT retained with bindings.workflow() and exports.workflow() |
| AI and cron | Workers AI binding and * * * * * |
| Vars | BETTER_AUTH_URL and EMBEDDER |
| Secrets | Exactly BETTER_AUTH_SECRET and REQUEST_STATE_HMAC_KEY through bindings.secret() |
| Rate limit | Namespace 17171214, 120 calls per 60 seconds |
| Observability | Former config had no block; now explicitly enabled |
| Alias and text rules | Shared Vite/Vitest zod/v4 alias and HTML/Markdown text loader |

No Step 16 D1, KV or Hyperdrive ID is used by the Worker. Public account/project
IDs and parent-branch metadata identify the account and intended clone source;
they do not reuse an earlier step's resources.

The reference search found no executable use of wrangler.jsonc or the Wrangler
CLI before deletion. Only this step's wrangler.jsonc was deleted. The redundant
generated vite.config.mts was inspected and removed; vite.config.ts is the sole
Vite config. Wrangler is no longer a direct devDependency. SQL history is intact.

### Documentation and API checks

- https://developers.cloudflare.com/cf/wrangler/migrate/ documents SQLite
  exports, Workflow exports/bindings, and D1 --dir/--local behavior.
- https://developers.cloudflare.com/cf/projects/cloudflare-config/ documents
  bindings.secret(), typed entrypoints and Worker definitions. No unsupported
  secrets.required block was added to the new config.
- https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/
  says config:true can load private env files. Tests retain explicit emulated
  bindings and config:false; Vite's envDir:false skips private env files.
- The older Vite API page still describes configPath, unlike the current
  migration page and installed plugin 2.0.3. The config uses the v2 API.
- Local CLI metadata/help was inspected to port D1, KV, queues and account
  commands. No corresponding account API command was executed.

### Errors observed and fixed

Exact representative errors (repeated downstream errors omitted):

```text
--local is not supported by cf workers types.
src/draft-tools.ts(31,71): error TS2339: Property 'add' does not exist on type 'DurableObjectStub<undefined>'.
test/auth.test.ts(72,28): error TS18048: 'exports.default' is possibly 'undefined'.
src/skills.ts(3,27): error TS2307: Cannot find module './skills/v1/monthly-sales-review/SKILL.md' or its corresponding type declarations.
cloudflare.config.ts(12,7): error TS7022: 'implementation' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.
AssertionError [ERR_ASSERTION]: Carry-over: main
TypeError [Error]: Cannot convert v4 Miniflare option "modulesRules" to v5 options without losing behavior.
Bad Request: the request headers and body disagree: the body carries params.uri="ui://stockroom/orders-table.html" but the required Mcp-Name header is absent
task-status: 403 Forbidden: this operation requires additional OAuth scopes. Reconnect and consent to the requested permissions.
```

Fixes, in order: removed --local from inherently local type generation after
inspecting its implementation; used typed cf-worker entrypoint/Worker definition
references; put the Markdown declaration in a file without a skills.ts basename
collision; added an explicit Promise<Response> fetch return type; normalized
the loader's absolute entrypoint path for comparison; supplied explicit modules
to Miniflare v5; added the MCP URI header; added reports:read to the disposable
token. No authorization policy was weakened.

Early source/type lookups found obsolete paths; current package exports were
then inspected. Tool-call quoting and patch-validation errors occurred before
execution and were corrected. A Vite warning about an extensionless config
import was fixed by adding .ts, without suppressing the warning.

### Local validation after migration

- npm install passed: 330 packages audited, zero vulnerabilities.
- npm run typecheck passed, including runtime type generation for 2026-12-14.
- npm run build passed: 867 modules transformed by Cloudflare's Vite plugin.
- Built Worker widget test passed: all four HTML resources read through
  authenticated MCP in Miniflare with a disposable local identity.
- npm test passed with exit code 0 after wrangler.jsonc was deleted: all 23
  Node checks passed (20 policy, 2 configuration/default-policy, 1 built-widget),
  followed by `Isolated suites: 22 passed, 0 failed, 22 total.`
- All 23 inherited SQL migration files still match Step 16 byte-for-byte. Git's
  normal whitespace check passed, and protected files/earlier steps have no diff.
  A temporary whitespace check with core.autocrlf disabled misclassified CRLF
  line endings; the normal repository configuration was then used successfully.
- No CI, deployment, live-client, Claude or manual eval result is claimed.

### Changed files and how to explain them

| File | Explanation |
| --- | --- |
| .gitignore | Migrator-created local exclusions for private env files, generated state and dependencies. |
| cloudflare.config.ts | Typed cf bindings, triggers and exports with placeholder resource IDs. |
| vite.config.ts | Cloudflare Vite plugin with remote bindings and private env loading disabled. |
| build/text-imports.ts | Shared text imports for HTML/Markdown and exact zod/v4 alias. |
| package.json | Pins migration tooling, removes direct Wrangler, and updates build/types/test commands. |
| package-lock.json | Records the resulting dependency tree; npm reported zero vulnerabilities. |
| tsconfig.json | Includes .cloudflare/types and the new config/build sources. |
| vitest.config.ts | Shares the production text loader and alias while retaining local bindings. |
| src/index.ts | Adds only a Promise<Response> return annotation to break circular inference. |
| src/html.d.ts | Declares Markdown text imports alongside HTML. |
| scripts/config.mjs | Loads public typed config and derives deployment-check inventory. |
| scripts/approval.mjs | Makes remote entrypoints dry runs unless explicitly acknowledged after separate approval. |
| scripts/local.mjs | Invokes cf; D1 migration always uses --dir ./migrations --local. |
| scripts/bootstrap-dev.mjs | Uses local development instead of a remote D1 signup binding. |
| scripts/auth-migrate-remote.mjs | Retains its old filename but now runs exclusively local D1 migration. |
| scripts/cloudflare.mjs | Invokes cf, defaults D1 queries to local, and retains target/account checks. |
| scripts/database.mjs | Checks approval before private migration settings or external connections. |
| scripts/provision.mjs | Defaults to dry run, uses cf arguments and public targets; Hyperdrive credentials remain manual. |
| scripts/deploy.mjs | Defaults to dry run and retains the deployment guard before cf deploy. |
| scripts/deploy-guard.mjs | Uses the typed inventory; placeholder and receipt checks remain. |
| scripts/remote-check-dependencies.mjs | Provides typed inventory and explicit remote D1 only for approved checks. |
| scripts/remote-tenancy-checks.mjs | Uses cf list-command names with the existing checks. |
| scripts/check-remote-tenancy.mjs | CLI defaults to dry run; exports remain testable locally. |
| scripts/check-post-seed.mjs | Defaults to dry run before remote reads. |
| scripts/check-step17-ready.mjs | Gives readiness checks a dry-run default. |
| scripts/check-parent.mjs | Requires acknowledgement before parent/account queries. |
| scripts/check-threshold-readonly.mjs | Defaults to dry run and makes its eventual remote D1 scope explicit. |
| scripts/seed.mjs | Retains local fixture helpers and gates the remote CLI with dry run. |
| scripts/seed-step17-demo.mjs | Uses typed inventory and dry-run gate before routing or writes. |
| scripts/migrate-all.mjs | Defaults to dry run before Neon credentials or writes. |
| scripts/embed.mjs | Defaults to dry run before AI/migration credentials or embedding writes. |
| scripts/real-retrieval.mjs | Checks approval before private settings and uses explicit remote D1 scope. |
| scripts/eval-retrieval.mjs | Defaults to disposable test backend; separately gates the real backend. |
| scripts/analyze-retrieval.mjs | Defaults analysis to dry run before private settings. |
| scripts/inspect-chatgpt-oauth.mjs | Uses local cf D1 for its read-only SQL diagnostic. |
| scripts/watch-event-diagnostic.mjs | Uses cf observability tail, with dry-run default and filtered output. |
| scripts/test-local.mjs | Adds configuration/default-policy and built-widget checks to local preflight. |
| scripts/test.mjs | Copies shared build loader and new generated type directory for disposable drills. |
| scripts/check-secrets.mjs | Skips generated .cloudflare files and retains private-file exclusions. |
| test/configuration-baseline.json | Preserves public prior Step 17 settings for the carry-over comparison. |
| test/configuration.test.mjs | Checks all carried settings and dry-run command defaults. |
| test/built-widgets.test.mjs | Tests all four real built widget resources over authenticated local MCP. |
| RESOURCE-PLAN.md | Records completed local conversion and remaining resource/credential approvals. |
| NOTES.md | Records decisions, real errors, validation and this file-by-file explanation. |
| wrangler.jsonc (deleted) | Removed after comparison and executable-reference checks passed. |

## Capacity and manual work

See RESOURCE-PLAN.md for official free-plan limits checked 2026-12-14 and the
manual/approval gates. Need 2 spare Hyperdrive configs, 4 queues and 1 D1 database.
Account usage has not been queried. No cloud resources were created.

## Reflection (learner to complete in their own words)

What I learned: [to be completed by the learner]
What was hard and how I got past it: [to be completed by the learner]
What I will learn next on my own: [to be completed by the learner]
