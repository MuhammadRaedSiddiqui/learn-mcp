# Stockroom Inventory security review

## Trust boundaries

An MCP host and its model can propose inputs. Neither establishes identity, company membership, purchasing authority or human intent. Treat notes, supplier terms, tool arguments, browser origins and callback addresses as untrusted. Protect bearer tokens, organization boundaries, private drafts, stock counts, purchase commitments and audit records.

Better Auth stores identity and membership in D1. The Worker verifies access, then scopes Neon transactions and Durable Objects to the caller. HTML resources contain static application code. Data reaches them through the host bridge. The connector has no supplier messaging or payment capability.

## Threats and regression evidence

Run npm run ci from this step. Table entries identify local checks. A local pass does not establish remote configuration or host behavior.

| Risk | Control | Test |
| --- | --- | --- |
| Forged, expired, wrong-resource or session token | Signature validation, at+jwt, exact issuer, sole audience, expiry, user and company claims | test/auth.test.ts invalid signatures, mixed audience, expired and session JWT cases |
| OAuth callback substitution or registration flood | Exact callback policy, PKCE, IP throttling, session-bound consent | test/dcr.test.ts mixed allowlist, registration limit and unregistered callbacks, test/oauth-flow.test.ts authorization and refresh |
| Hostile browser or batch bypass | Trusted origins only, reject arrays, authorize the body operation | test/auth.test.ts discovery and origin, unknown tools and batch requests |
| Privilege escalation or stale membership | Current D1 role and OAuth scope on every call, recheck before business commit | test/inventory.test.ts staff and read-only denials, test/auth.test.ts demotion and removal |
| Cross-tenant disclosure or substitution | Force RLS with transaction-local company, composite keys, restricted connector, no client tenant argument | scripts/test-local.mjs seven-table reads, empty context, forged writes, foreign references, test/stockroom.test.ts overlapping SKUs and order IDs |
| Resource leakage through a shared cache | Private references, no-store responses, read scope and the same database helper | test/stockroom.test.ts catalog, terms and prompt restrictions |
| Stored instructions in supplier or order notes | Mark content untrusted, render escaped text, no automatic tool execution, separate write authorization | scripts/test-local.mjs hostile supplier fixture, test/stockroom.test.ts supplier and order injection assertions, test/screens.test.mjs HTML escaping |
| Tampered, declined or misdirected confirmation | Five-minute signed state tied to origin, caller, tenant, operation and inputs. Native elicitation or explicit two-call fallback | test/auth.test.ts forged confirmation, test/stockroom.test.ts changed inputs, decline and cross-company confirmation |
| Duplicate issue or receipt | Unique company submission and movement keys, request hash, conditional status update and atomic lines | test/stockroom.test.ts repeated issue, full delivery twice, conflicting adjustment and cancelled receipt |
| Private draft overwritten, read by another caller or used after expiry | Per-caller SQLite object, revision checks, 24-hour expiry and submission lease | test/user-state.test.ts isolation, eviction, expiry, concurrent edits and late completion, test/stockroom.test.ts stale draft approval |
| Resource exhaustion | Per-caller fixed window, HTTP 429 with Retry-After, bounded schema and page sizes | test/user-state.test.ts 60 simultaneous admissions and HTTP 429, test/stockroom.test.ts pagination |
| Sensitive telemetry or misleading operation names | Allowlisted names, HMAC pseudonyms, query redaction and limited outcomes | test/observability.test.ts sanitized events and correlation IDs, scripts/check-architecture.mjs |
| Wrong deployment or stale sales configuration | Separate D1, pinned Hyperdrive IDs, independent object bindings, exact Worker targets | test/configuration.test.mjs and scripts/check-architecture.mjs |

## Residual risks and response

- A model can see a fallback challenge. The fallback relies on a trusted host to obtain the human's explicit answer. Prefer native elicitation. A signature prevents changes to the reviewed payload. Exact retries can return the same receipt. The application cannot prove a person typed an answer in an untrusted host.
- RLS protects against omitted filters. A compromised Worker or owner credential could choose a different transaction tenant. Limit access to Worker settings, keep owner credentials out of Hyperdrive and rotate compromised credentials in the affected environment. Verify access again with both companies.
- Review notes as data. Injection tests demonstrate inert rendering and absence of automatic writes in this application. They do not certify a model's decisions. Run the adversarial evaluation cases in each supported host.
- Sign-up creates an independent organization. Possessing an account does not grant access to an existing customer's inventory. Only seed known test organization IDs. Production onboarding must verify customer identity, membership and role.
- Investigate anomalies by environment, timestamp and X-Request-Id. If exposure is suspected, stop promotion, restrict access to the affected environment, preserve redacted evidence, revoke affected sessions and credentials and verify tenant separation before restoring access. Follow the release checklist in NOTES.md for rollback.
