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

## Capacity and manual work

See RESOURCE-PLAN.md for official free-plan limits checked 2026-12-14 and the
manual/approval gates. Need 2 spare Hyperdrive configs, 4 queues and 1 D1 database.
Account usage has not been queried. No cloud resources were created.

## Reflection (learner to complete in their own words)

What I learned: [to be completed by the learner]
What was hard and how I got past it: [to be completed by the learner]
What I will learn next on my own: [to be completed by the learner]
