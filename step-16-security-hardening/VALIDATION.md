# Step 16 validation

Updated: 2026-12-14. Local edits remain in this step folder. The agent has not
opened user secret files, committed, pushed or tagged. Remote operations and
credential-bearing commands were run by the user in their own terminal.

## Live evidence reported by the user

Endpoint: `https://learn-mcp-step-16.gfxposting.workers.dev/mcp`.
Last reported version identifier: `2f32bd71-9a94-433c-969b-8b53ccf71167`
(recorded before the latest ChatGPT check; no newer version ID supplied).

| Check | Reported result |
| --- | --- |
| Pre-deploy account/resource/Neon checks | PASS; pre-deploy command wrote the guard receipt |
| Post-seed checks | Final operator rerun: 10 passed, 0 failed |
| Shared and enterprise data | 11 own-company orders each; foreign company/demo hidden; 200-order demo sentinel populated |
| Embeddings | Each tier: 6/6 product vectors, 3 policies, 6 vector passages |
| Live public smoke | PASS: HTTP 401 without a token, OAuth metadata, sign-in page |
| Live Inspector, shared admin | Order 701 succeeds; order 801 returns `Order not found. Use an order ID from your current company.` |
| Live scope step-up | PASS, reported by the operator in Inspector |
| Live destructive confirmation and invalid retry | PASS: `clear_draft` requested confirmation; wrong word refused; draft unchanged |
| Earlier separate valid confirmation | Operator reports that the correct word `CLEAR` cleared the draft in an earlier call |
| Live foreign-server token refusal | NOT COMPLETED; validation failed before any request to Step 16 |
| Live Claude connection | Works, reported by the operator |
| Live ChatGPT connection | PASS, operator-reported 2026-12-14: order 701 allowed, order 801 refused, then order 701 allowed again |

ChatGPT OAuth investigation, 2026-12-13: operator-run public probes verified
both steps' metadata and HTTP 401 discovery challenges. Step 16 advertises
`offline_access`, `refresh_token` and S256 correctly. A read-only D1 query
(0 rows written) found two ChatGPT registrations with only `mcp:tools` in
consent and zero refresh-token records. This confirms missing operation and
offline grants; it does not establish which request produced ChatGPT's UI error.
The candidate initial-challenge fix requests explicit offline/tool consent
without extending the 300-second token lifetime or changing authorization.
The subsequent operator-reported ChatGPT check passed: 701 allowed, 801 refused,
701 allowed again. The agent did not deploy. No claim is made that a refresh
exchange or access beyond the five-minute lifetime was observed. Existing links
must not be assumed to gain scopes automatically on Reconnect.

Candidate fix local verification: 39 tests passed across `oauth-flow.test.ts`
(4), `permissions.test.ts` (24) and `auth.test.ts` (11), plus 20 deployment-check
tests. The added OAuth case derives requested scopes from the actual initial
401 challenge, obtains and rotates refresh access, retains 300-second access
tokens and the sole MCP audience, and confirms that an admin scope cannot
replace the live database admin role. Existing narrow-grant refusal cases pass.
Typecheck passed. Secret scan: 171 text files scanned, 4 secret-like filenames
excluded before reading, 0 findings. These were focused local results;
the subsequent full-suite run is recorded below.

## Final STOP 4 verification

Full `npm test`: exit 0; 285 Worker tests across 22 isolated suites passed,
plus 20 deployment-check tests; zero failures. Evidence:
`.wrangler/evidence/oauth-full-tests.log`.
Latest typecheck: exit 0, `.wrangler/evidence/oauth-challenge-typecheck.log`.
NOTES.md begins with the live `/mcp` URL and retains three blank reflection
lines for the learner. Final secret scan: exit 0; 171 text files scanned,
4 secret-like filenames excluded before reading, 0 findings. Evidence:
`.wrangler/evidence/stop4-secrets-final.log`. `.dev.vars.example` retains only
variable names with empty assignments. No secret file was opened.

Live foreign-server token test not completed. Wrong-audience and wrong-issuer
refusal is covered by local tests. The exact tests in `test/auth.test.ts` are
`refuses another audience tokens` and `refuses another issuer tokens`.
`test/permissions.test.ts` additionally tests
`refuses a signed token with multiple audiences`.
The live attempt failed while validating the Step 15 token in the operator's
terminal; Step 16 was never called with it. No live foreign-token pass is claimed.

## Historical local STOP 3 checkpoint

The following table records the earlier pre-deployment checkpoint, not the final
requested rerun. Subsequently, 284 Worker tests across 22 suites and 20 deployment
checker tests passed in `.wrangler/evidence/widget-isolation-full-final.log`;
typecheck passed in `.wrangler/evidence/widget-isolation-typecheck.log`.
The final verification results supersede this historical checkpoint and appear
above. No tokens or draft identifiers are recorded in this document.

| Command/check | Result | Evidence |
| --- | --- | --- |
| Full `npm test` | 268 tests, 20 isolated suites passed; 0 failed | `.wrangler/evidence/full-tests-final.log` |
| Final `npm test -- test/security.test.ts` | Expanded 14-test suite passed after final error-code and credential-redaction changes | `.wrangler/evidence/security-final.log` |
| `npm run typecheck` | Exit 0, including generated Worker binding types and all tests/widgets | `.wrangler/evidence/typecheck-final.log` |
| `npm run check:secrets` | Exit 0; zero secret-pattern matches; private filenames excluded before any read | Re-run output and `scripts/check-secrets.mjs` |
| Pinned Inspector 2.19.0 | Six CLI checks and one direct HTTP check passed | `.wrangler/evidence/inspector.json`, `inspector.log` |
| Historical migrations | All 18 inherited files byte-identical to Step 15; new migrations additive | Copy/evidence audit |
| Ignored private/build files | `.dev.vars`, `.env.neon-step16`, `.wrangler`, `node_modules`, `dist` ignored | `git check-ignore` |
| Cloudflare read-only preflight | Correct throwaway account; 3 existing D1 databases | Public account ID and database-count check |

The expanded security suite includes one additional case beyond the full run,
so 269 distinct current cases have passed across these commands. The complete
268-case run was green before that targeted refinement; it was not falsely
reported as a single 269-case full run.

Inspector verified strict 31-tool schema discovery, resource listing, widget HTML,
a narrowly scoped company read, unauthenticated refusal and insufficient-scope
refusal. The latter is also independently HTTP 403 with the correct scope
challenge and zero invitation writes. Inspector 2.19.0 exits 1 for this scope
challenge and 3 for unauthenticated access; the harness checks the precise
diagnostic and server outcome. No interactive browser, production key, user
secret file or remote account was used for the Inspector runtime.

The initial full run's failures are preserved in `full-tests.log`: cold setup
exceeded the old 10-second hook timeout; an admin-denial message needed to be
clearer; and one large identity-injection matrix exceeded the new 120-call limit.
The hook now allows 30 seconds, the message states the required admin role, and
four independently seeded matrix cases preserve all checks under the real limit.

The live foreign-server token attempt remains incomplete. Live refresh renewal
has not been independently demonstrated by the reported order sequence.
Screenshots, reflection,
Git review/commit/tag/push remain the learner's work. See RESOURCE-PLAN.md for the
approved inventory and MANUAL-CHECKS.md for reproducible client steps.
