# Step 16 security review

Local hardening is implemented; see VALIDATION.md for completed checks and gaps.
The user created the approved Step 16 resources, ran migrations and deployed
`https://learn-mcp-step-16.gfxposting.workers.dev/mcp`, most recently reporting
version `2f32bd71-9a94-433c-969b-8b53ccf71167`. Secrets were uploaded privately
by the user. The reported live Inspector checks include an allowed own-company
read, a refused foreign order, scope step-up and confirmation refusal. The latest
full local run passed 285 Worker tests and 20 deployment-check tests; typecheck
passed. No deployment was performed by the agent.

Live foreign-server token test not completed. Wrong-audience and wrong-issuer
refusal is covered by local tests. The exact tests in `test/auth.test.ts` are
`refuses another audience tokens` and `refuses another issuer tokens`; they use
signed local fixtures and change the relevant claim independently. Also,
`test/permissions.test.ts` has `refuses a signed token with multiple audiences`.
The attempted live foreign-token check failed in the operator's terminal during
Step 15 token validation, before Step 16 was called. It supplies no live Step 16
refusal evidence and must not be recorded as a live pass.

The latest operator-reported post-seed run passed all 10 checks in both tiers.
Live `clear_draft` asked for confirmation; the wrong typed word was refused and
the draft stayed unchanged. A separate earlier live call using the correct word
`CLEAR` cleared its draft. No confirmation token or draft identifier is recorded.

ChatGPT connection investigation (2026-12-13): live discovery advertises
`offline_access`, refresh grants and S256, but the two inspected ChatGPT clients
have only `mcp:tools` consent and zero refresh-token records. That grant lacks
all operation scopes and cannot obtain refresh access. A local candidate fix
adds `offline_access` and the advertised tool scopes to the initial challenge,
so a client can request explicit consent; it never expands an existing grant.
The 300-second lifetime, exact audience/issuer checks, per-tool scopes, live
membership/admin checks and confirmations remain enforced. On 2026-12-14 the
operator reported a live ChatGPT pass: 701 allowed, 801 refused, 701 allowed
again. This verifies the reported access/isolation sequence, not a refresh
exchange or persistence beyond the five-minute access-token lifetime.

## Assets, attackers and entry points

Protect company sales, customer/product labels, policy passages and playbooks;
D1 accounts, memberships and OAuth grants; signing/encryption keys; drafts and
submission receipts; imports, reports, tasks, events and webhook subscriptions;
availability and account spend. The verified token selects one company. D1 is
the authority for current membership and role. Neon business records have forced
RLS and non-bypass connector roles. Queues and Workflow parameters carry identity
envelopes, never bearer tokens or authoritative role snapshots.

Attackers include unauthenticated callers, compromised clients, members guessing
another company's IDs, removed/demoted users with old jobs, outsiders whose text
appears in records, hostile callback operators, and thieves replaying tokens or
confirmation state. Models, widgets, metadata and database/import/event text are
not authorization authorities.

The review covers `/mcp` and all 31 tools; OAuth/discovery/sign-in routes; shared
and company-specific skills and their resource reads; four React widget resources;
UserState and CompanyEvents Durable Objects and alarms; import queue/DLQ consumers;
report Workflow steps, waits and retries; task creation/get/update/cancel adapters;
event polling, streams, outbox cron, queue delivery, subscriptions and the signed
public diagnostic callback. This server registers no prompts. It has no delete-note,
cancel-order or replacement-import tool; the existing CSV import adds orders.

## Ranked risks, implemented fixes and proof

| Rank | Risk and fix | Tests proving the control |
| --- | --- | --- |
| Critical 1 | Foreign issuer/audience, missing/expired token, ID JWT. Better Auth verifies signature/standard claims; the additional policy requires issuer `<origin>/api/auth`, sole audience `<origin>/mcp`, numeric future expiry, `at+jwt`, consistent subject/user and valid company identity. | `auth.test.ts`: wrong issuer/audience/signature/nbf/type, membership loss. `permissions.test.ts`: missing/invalid expiry, multiple audiences and mismatched identity. `oauth-flow.test.ts`: real PKCE issuance and refresh for Inspector and both ChatGPT callback forms. |
| Critical 2 | Cross-company access through guessed IDs, injected company names, shared caches or resources. No tool accepts company/user selectors. Parameterized tenant transactions, forced RLS, exact skill URIs, private skill cache hints and `Cache-Control: no-store` apply. | `tenancy/isolation.test.ts`: every advertised tool rejects four identity fields, foreign order/customer/product IDs, settings cache separation, membership loss. `sales.test.ts`, `skills.test.ts`, `widgets.test.ts`, `events.test.ts`, `tasks.test.ts`: both tiers and resource/job ownership. |
| High 3 | Destructive action induced by data, tampered state or replay. Typed form MRTR and a two-call fallback share the SDK HMAC codec, 120-second expiry, full context binding and atomic one-use consumption. | `confirmations.test.ts`: all 11 consequential/destructive tools ask; valid typed form; missing, tampered, expired, changed but schema-valid arguments, changed tool/draft, wrong text, decline/cancel, other user/company, fallback and concurrent replay. Task cancellation uses the same gate in its adapter. |
| High 4 | Overpowered tokens or stale request roles. Explicit per-operation scopes, SDK `requireScopes`, live D1 membership per request and a second role guard inside tools. Role checks are independent of scope grants. Policy/threshold/order writes recheck live authority after earlier awaits. | `permissions.test.ts`: every registered tool, exact scope strings, narrow read token, all extension gates, scoped member denied, stale admin context after removal/demotion, batch refusal. Existing auth and tenancy suites retain database/RLS guards. |
| High 5 | Background work retains revoked authority. Imports check current admin authority per row and immediately before order/event writes. Report pages, saves, approvals, publication and task updates recheck relevant current identities. Webhook sends recheck after DNS/signing awaits, and streams end at token expiry. | `imports.test.ts`: removed/demoted initiating admin mid-run. `reports.test.ts`: removed starter and demoted approver before publish. `tasks.test.ts`: cancellation, ownership and current authority. `events.test.ts`: removed subscriber, removal during DNS, revoked producer and stream expiry. |
| High 6 | Outsider-written data becomes instructions or HTML. Successful tool results mark record data untrusted in text and `_meta`; company skills quote/escape every data line. Widgets use React text nodes and deny external CSP connections. Reads never dispatch tool names from record text. | `security.test.ts`: an outsider customer label holds HTML and an instruction; a real read returns it as untrusted, an unconfirmed invitation performs no write, and the actual OrdersTable row component renders escaped text. `skills.test.ts`: quote/fence/frontmatter/HTML breakouts stay data. |
| High 7 | Secrets or full personal data leak in errors, logs or audit. Fixed public errors, allowlisted driver diagnostics, record-value redaction and no raw Workflow exception rethrow. Tool audit records contain only opaque user ID, tool, time, outcome and record ID; never arguments or confirmation tokens. | `security.test.ts`: real fixed test-key canaries in driver errors and record values; capture logs/results; inspect allowlisted audit fields, including invalid tool inputs. `reports.test.ts`: private injected runtime errors stay out of status results. `check:secrets`: scans eligible source/config files without opening secret files. |
| Medium 8 | Abuse or malformed/oversized inputs. Strict tool objects, bounded IDs/dates/enums/lists/text, bounded queue envelopes and event parameters, 131,072-byte streaming HTTP body limit, SDK input element cap, 120 calls/user/minute and 20 write attempts/minute. Native Cloudflare binding adds edge limiting; the DO counter is strict and remains effective if the binding is absent/unavailable. | `security.test.ts`: malformed inputs, lying Content-Length, concurrent read limits and user/company isolation. `draft-tools.test.ts` and `user-state.test.ts`: write limits and durable resets. Import/retrieval/task/event suites cover their formats and bounds. |
| High 9 | Callback SSRF, token forwarding or privileged unattended jobs. Strict HTTPS/public-address checks, no redirects, signed callbacks and current identities before sends. A scheduled outbox service uses its own identity and a NOLOGIN SQL role limited to outbox SELECT and delivery-column UPDATE, under forced RLS. | `events.test.ts`: private-address rejection, signatures, retries, tenant isolation and revoked delivery. `security.test.ts`: post-DNS authority refusal, no outbound Authorization/key forwarding, service role cannot read customers, insert orders or update payloads. |
| High 10 | New step changes resources still being graded. Separate Worker/resource names and IDs, new Neon branch from Step 15, immutable historical migrations and additive Step 16 migrations. Deployment guard requires correct IDs and recent pre-deploy evidence. | Local copy checks preserved all 18 historical migration bytes. Full test harness checks migration upgrades/idempotence and both database tiers. The user reported a passing pre-deploy receipt and approved-resource deployment; post-seed verification passed for both tiers. |

## Tokens, scopes and two guards

`src/permissions.ts` explicitly maps every tool. `mcp:tools` permits discovery,
not a wildcard action. Named scopes separate sales reads, order writes, company
reads/admin, policy reads/writes, imports, report reads/writes/approval and event
reads/management. Task/event/skill/resource adapters pass through the same scope
boundary. Invalid credentials receive HTTP 401 with protected-resource discovery;
missing scopes receive HTTP 403 with `insufficient_scope`. A denied role remains
a recoverable MCP tool error with a clear `403 Forbidden` message for existing
clients. A token with an admin scope still needs a current admin membership in D1.

The provider issues five-minute OAuth access tokens with PKCE and rotating refresh
tokens. It omits `openid`, `profile` and `email`: the pinned Better Auth release
otherwise adds UserInfo as another audience. Actual OAuth-flow tests assert that
both initial and refreshed tokens name only this server and preserve consented
company selection. No user's token is forwarded to Neon, AI or webhook services.

The second guard reads D1 role/membership at execution time, independent of token
scope checks. Neon additionally enforces forced row isolation. D1 and Neon cannot
share an atomic transaction: revocation takes effect at the next live check, and
there is a small unavoidable cross-service race after a check. High-consequence
external sends perform their final check after DNS and signature preparation.

## Confirmation binding and client behavior

The codec is SDK v2 `createRequestStateCodec`, with Wrangler secret
`REQUEST_STATE_HMAC_KEY` and a 120-second lifetime. `bindConfirmation` returns
canonical JSON of exactly:

1. Worker origin/resource boundary;
2. verified company ID;
3. verified user ID;
4. MCP method;
5. tool/operation name;
6. all business arguments, with object keys sorted recursively.

Only the two advertised fallback fields, `confirmationToken` and
`confirmationText`, are excluded from business arguments. The SDK stores the
binding as a keyed tag, not readable arguments. The signed payload holds a nonce,
expiry and target fingerprint, with no credentials or full personal data. The
codec signs rather than encrypts its payload. Verification is installed at the
SDK request-state seam; the fallback explicitly invokes the same verifier.

The one-use nonce is consumed in a tenant/user Durable Object transaction. Draft
clear/submit also bind the draft/pending/receipt snapshot and recheck that snapshot
inside the actual DO mutation transaction. Member removal fingerprints the target
membership. A changed target, changed arguments, another user/company, an expired
state or a reused nonce performs no action. An uncertain failed write requires a
fresh confirmation; existing draft/order receipt recovery prevents duplicate orders.

Form clients receive `input_required` with `elicitation/create`, `mode: form`, an
exact effect summary and a named word. No form requests a password, key, token or
payment detail. Clients without elicitation receive a recoverable `isError: true`
result containing the summary, required word and sealed token as JSON text, then
repeat the same tool arguments with both fallback fields. This preserves each
tool's existing object output schema. The widget provides a typed review screen
and keeps the token out of visible UI. A fallback client must actually ask its
user: a server cannot cryptographically distinguish a human typing from a lying
client fabricating that response. Injection tests prove no write without the
server-enforced confirmation; they do not claim all model prompt injection is solved.

Covered actions: clear draft, remove member, replace settings/playbook/policy,
create order, submit draft, bulk import, invite member, approve report, configure
event threshold, and task cancellation. Long-report size confirmation retains its
durable task ID, initiating-user check and live membership check; it is not a
stateless authorization token.

## Background and service boundaries

User jobs carry only company/user/request IDs. Consumers resolve current routing
from D1. Imports recheck admin authority before each consequential row write;
Workflows recheck membership after waits/retries and administrator authority at
publication. Revocation closes existing jobs with a fixed refusal reason; this
bounded bookkeeping does not create orders or publish/send business data.

The outbox cron runs as `service:event-outbox`. Its fixed service API sets SQL
role `learn_mcp_step_16_outbox`, which has no login, bypass-RLS, create or broader
business privileges. It can only read the event outbox and update published time,
attempt count and refusal reason. Revoked producer rows are closed with a refusal
reason, so they neither send nor block later authorized events. Draft expiration
runs as `service:draft-expiry`, can only expire its object's editable draft, and
retains frozen submission recovery state. Audit pruning is bounded local storage
maintenance, not an action on external business records.

## Secrets, audit and rotation

Only names appear in `.dev.vars.example`. Tests disable implicit env loading and
use public disposable values from `test/runtime-config.ts`. Never reuse those in
a deployment. The agent never reads local secret files or generates/prints
production values, and never runs `wrangler secret put`.

| Secret | Rotation procedure and effect |
| --- | --- |
| `REQUEST_STATE_HMAC_KEY` | User runs `npx wrangler secret put REQUEST_STATE_HMAC_KEY --name learn-mcp-step-16 --env-file .\test\local.public.vars` and enters a newly supplied high-entropy key of at least 32 bytes. Outstanding confirmations fail; restart them. Update local `.dev.vars` privately. Secret upload/publishing requires the user's deployment approval. |
| `BETTER_AUTH_SECRET` | Do not simply overwrite an encryption key while D1 still contains encrypted JWKS/private material. Follow Better Auth's versioned `BETTER_AUTH_SECRETS` migration: first add the current value as version 1 everywhere, then distribute the new version as a secondary accepted key, then promote it. Retain the legacy fallback and older versions while encrypted records still need them; back up the new Step 16 D1 database before a key migration. The pinned library reads the versioned environment variable even with an explicit legacy `secret`. User uploads the ring using `npx wrangler secret put BETTER_AUTH_SECRETS --name learn-mcp-step-16 --env-file .\test\local.public.vars`. This is a future operational rotation, not another secret required for initial setup. |
| Better Auth JWT/JWKS private signing keys | Managed in encrypted D1 records by the JWT plugin. Use its documented rotation interval/grace period, keep old public verification keys for the maximum outstanding token lifetime, and verify a real OAuth exchange afterward. Emergency revocation of a signing key invalidates its access tokens; reconnect clients. Do not print or hand-edit private key values. |
| Neon connector password and owner connection credentials | Rotate the new branch's role/password in Neon, update both Step 16 Hyperdrive origins with query caching disabled, and update only the ignored Step 16 migration settings locally. Test both databases/roles before retiring the old password. Never change Step 15's branch, roles or Hyperdrive origins. The owner credential is used only by approved migration/seed scripts; the Worker uses only Hyperdrive. |
| Cloudflare/Neon CLI/API credentials | Revoke a compromised credential in that throwaway account's dashboard, replace it with least required permissions or reauthenticate the CLI, and verify public account/project IDs before continuing. These are operator credentials, not Worker bindings. Never put them in source or tool results. |
| External webhook signing secret / diagnostic receiver key | External subscribers unsubscribe and re-subscribe with a new key through their client configuration. Diagnostic receiver keys rotate through stop/start of `event_test_subscriber`; old keys stop verifying. No key appears in that tool's result. Never collect keys through an elicitation form. |
| OAuth client secrets and refresh tokens | Clients rotate their own stored client credentials and revoke affected refresh grants through the provider's revocation endpoint, then reconnect. Existing JWT access tokens expire within five minutes; membership removal additionally takes effect at the next request/stream check. |

Tool audit is stored in the tenant/user UserState object. It retains the latest
500 records per object, not an immutable compliance archive. Fields are ID, opaque
user ID, tool, UTC timestamp and outcome. Invalid arguments, scope refusals and
confirmation failures are audited without input values. Background transaction
logs include the acting opaque user/service identity, tenant namespace and request
ID, never SQL values, tokens, connection strings or exception messages. Workflow
callback errors are reduced to fixed text before runtime serialization. A test
that mocks an error *inside the emulator itself* can still print that artificial
marker; this is separate from application error handling and carries no real key.

## Limits, widgets and residual risk

Every authenticated MCP request uses the strict per-user DO counter (120/minute),
including reads and extensions. Registered writes and task mutations use a second
20/minute counter. Native binding namespace `16161213` adds approximate edge
limits; its availability is verified on deployment, with the strict DO fallback
remaining active. Counters/nonce ledgers are strongly consistent across locations.
HTTP bodies are bounded while streaming, even when Content-Length is false.

Widgets use standard MCP Apps, React text rendering, bundled assets, no arbitrary
HTML insertion and CSP with no external connection/resource domains. Widget
visibility is never an authorization control. Imported/database/event text is
untrusted even when an administrator saved it. Event schemas deliberately omit
customer email/address/phone and bound customer display names.

Callback DNS validation cannot pin the later Workers fetch to the exact resolved
IP. Strict public-address validation, HTTPS, redirect rejection and public-fetch
compatibility flags reduce SSRF exposure, but DNS rebinding remains a platform
limitation requiring a dedicated controlled egress proxy for a higher assurance
production deployment. Likewise, client-side display escaping and confirmations
limit injection damage; they do not make arbitrary model reasoning trustworthy.

## Evidence and deployment gates

Baseline copy: 197 tests across 17 suites passed. During hardening, confirmation,
permission, draft, import, report, event and task suites were exercised separately.
An initial full run exposed a setup timeout, a role-message assertion and an
isolation matrix exceeding the new limit; these were corrected without weakening
the production checks. The full run passed 268 tests in 20 suites. After final
error-code/credential redaction refinements, the expanded security suite passed
14 tests, including the additional connector-password case. Final typecheck and
secret scan passed. Inspector passed six CLI checks plus a direct HTTP 403/no-write
check. Inspector 2.19.0 reports insufficient scope as exit 1 with its precise
missing-scope message, while unauthenticated refusal is exit 3; the harness
asserts both behaviors rather than assuming their exit codes match. The user
reported live HTTP 401 without a token, successful shared-company order 701,
and foreign order 801 refused with the generic not-found message. Post-seed
verification reported 10 passes and 0 failures. Subsequent operator reports also
verify live confirmation refusal and the ChatGPT own/foreign/own sequence.
Live foreign-token refusal and refresh renewal remain unverified, as stated
above and in VALIDATION.md. Local logs live under `.wrangler/evidence/` and are ignored
by Git. No reflection or screenshot has been fabricated.

Before STOP 3 the user receives `RESOURCE-PLAN.md`: every new resource, inherited
branch target, role/bootstrap change, migration, demo seed and deployment. The
server URL is added as the first line of NOTES.md only after a successful deploy
and live `/mcp` verification. See MANUAL-CHECKS.md for client checks and screenshots.

## Sources checked

* [MCP security practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices)
* [Authorization security](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)
* [MRTR](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr) and [elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)
* [SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/) plus installed 2.4.0 public types/implementation for codec, scope and registration APIs
* [Better Auth resource/token behavior](https://better-auth.com/docs/plugins/oauth-provider/tokens) and [versioned secret rotation](https://better-auth.com/docs/reference/security)
* [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/) and [rate limits and DO strict limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
* [MCP Inspector CLI](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/cli)
