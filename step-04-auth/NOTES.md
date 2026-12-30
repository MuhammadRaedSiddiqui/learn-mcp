Live /mcp URL: https://learn-mcp-step-04.bhairaed636.workers.dev/mcp

# Step 04 progress

## Current status

Tool text now includes the returned note details, note summaries with pagination, and company member IDs/roles for text-only clients; structured results, schemas and authorization checks are unchanged.

Added Claude's exact OAuth callback https://claude.ai/api/mcp/auth_callback to the DCR allowlist, with registration, altered-callback rejection and full local OAuth flow tests.

The Worker is deployed. Its KV and D1 resources exist and are bound in wrangler.jsonc, remote migrations are applied, and the auth secret is set. MCP Inspector, ChatGPT and Claude have been tested live by hand as recorded below. No separate fetch service was built.

Claude and ChatGPT both use Dynamic Client Registration (DCR) on this deployment. A returning client can reuse its registration. The Step 04 README's “Configure Better Auth” prompt asks for cimd() with DCR as fallback. My implementation uses the fallback alone for the Workers compatibility reason below. The submission checklist asks for sign-in and own-note use in both clients. It does not list CIMD separately.

2026-12-08: changed legacy to "stateless" so Inspector v2.18 can use MCP 2025-11-25, matching Step 03's compatibility mode while retaining token, audience and company checks; the Step 04 README does not require "reject".

## Why DCR, and when to revisit CIMD

The former CIMD transport needed to resolve the hostname once, reject special-use addresses, pin the approved address, preserve TLS hostname verification and refuse redirects. Checking DNS and then calling ordinary fetch would lose that pinning. Workers blocks outbound TCP connections to Cloudflare IPs, which affected the ChatGPT endpoint during the earlier implementation.

DCR removes the need to fetch a client metadata document. ChatGPT can discover the registration endpoint, register a client and reuse its generated client ID. Better Auth handles the authorization-code/S256 PKCE flow and resource-bound tokens. This keeps the Worker/D1 design and needs no additional service or credential.

Trade-offs: anonymous registration consumes D1 state and creates an abuse surface; a client-provided name does not prove who operates it; DCR is a compatibility mechanism deprecated by the bootcamp's MCP profile. We constrain redirects, preserve PKCE and consent, limit registration traffic and keep scopes narrow. Revisit CIMD when a supported secure Workers transport is available. Do not reintroduce an ordinary-fetch workaround.

References checked:

- https://better-auth.com/docs/plugins/mcp
- https://better-auth.com/docs/plugins/oauth-provider
- https://better-auth.com/docs/plugins/oauth-provider/clients
- https://better-auth.com/docs/concepts/hooks
- https://better-auth.com/docs/concepts/rate-limit
- https://developers.openai.com/apps-sdk/build/auth (currently redirects to the Plugins authentication page)
- https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#considerations

## DCR controls

- mcp() remains the single OAuth server; no separate oauthProvider() was added. allowDynamicClientRegistration and allowUnauthenticatedClientRegistration are explicitly true. Removing cimd() stops discovery from advertising client_id_metadata_document_supported as true.
- Before registration, every redirect URI must match https://chatgpt.com/connector/oauth/<id> (one nonempty ID segment), https://chatgpt.com/connector_platform_oauth_redirect, exactly https://claude.ai/api/mcp/auth_callback, or an HTTP callback on exactly localhost, 127.0.0.1 or [::1]. ChatGPT and Claude callbacks accept no extra port, query or fragment. Credentials, fragments, lookalike hosts, alternate IP spellings and mixed allowed/disallowed lists are refused. Supplied logout redirect lists follow the same policy.
- The documented Better Auth before hook also validates client creation/update endpoints, so they cannot save broader redirect metadata. validateRedirectUri requires BOTH the allowlist and Better Auth's own registered-URI match, including its native loopback-port exception. Previously saved unsafe clients cannot bypass the new policy during authorization.
- clientRegistrationDefaultApplicationType is infer, so HTTP loopback Inspector callbacks use native rules. clientRegistrationRequirePKCE remains true. Discovery advertises S256. Only authorization_code and refresh_token grants are enabled.
- resource is the configured origin plus /mcp. The full flow passes it in authorization and token requests, verifies that the issued JWT audience includes /mcp, and successfully calls /mcp. OIDC can additionally include the userinfo resource in the audience array. Verification still requires this server's audience.
- Registration uses the existing D1-backed rate limiter at 10 requests per minute per client IP. advanced.ipAddress.ipAddressHeaders contains ONLY cf-connecting-ip. Cloudflare supplies/replaces that header on the deployed Worker. It is not trusted as user identity, company, membership or role, and there is no X-Forwarded-For fallback.
- Local requests do not inherently have a trusted Cloudflare header. Rate-limit tests explicitly set CF-Connecting-IP to emulate the edge; changing X-Forwarded-For does not evade the limit, while a different explicitly supplied Cloudflare IP gets a separate bucket. Tests do not establish that arbitrary local callers provide trustworthy IPs. The library's missing-IP fallback can share a bucket locally.

## Dependencies removed

Only these two packages were removed:

- @better-auth/cimd 1.7.30: its only application use was the removed cimd() plugin.
- ipaddr.js 2.3.0: its only application use was the deleted custom CIMD transport.

Source searches and npm ls --all showed no other consumers before removal. npm install reported exactly two packages removed. Afterwards npm ls @better-auth/cimd ipaddr.js --all returned an empty tree, and neither package remains in the manifest or lockfile. Required Better Auth, MCP, JWT, organization, Zod and test tooling dependencies were retained. No unrelated package cleanup was performed.

## Reproduce locally

From step-04-auth/ with dependencies installed, run `npm run typecheck`, then `npm test`. To repeat just the OAuth flows, run `npm test -- test/oauth-flow.test.ts`. Vitest uses emulated D1 and KV. The client callback URLs are test inputs and these tests do not drive the live client interfaces.

## Previous local verification

The following output records the earlier local run.

### Type check

```text
> learn-mcp-step-04@0.1.0 typecheck
> node scripts/local.mjs types && tsc
Runtime types generated.
Types written to worker-configuration.d.ts
typecheck exit: 0
```

### Tests

```text
> learn-mcp-step-04@0.1.0 test
> vitest run
Test Files  5 passed (5)
     Tests  103 passed (103)
  Duration  54.13s
npm test exit: 0
```

Tests cover allowed/refused registration, mixed lists, unsafe saved clients, exact registered-callback matching, registration rate limits, metadata without CIMD and with registration/S256, and four complete DCR -> authorize -> token -> /mcp -> refresh flows (Inspector, both ChatGPT callback forms and Claude). User/company isolation, resource, prompt, role/demotion/removal, missing-token discovery, invalid signature, issuer, audience, expiry and token-type tests still pass. Legacy Inspector compatibility preserves authorization checks. Tool text carries returned values, pagination and clear empty-list results without including note bodies in lists. Company claims stay bound through refresh even when the browser session changes company.

The tests use explicit emulated bindings and test-only credentials; local Wrangler scripts use test/local.public.env and do not load .dev.vars or implicit .env files. No secret values or resource IDs are included in these notes.

## Other retained configuration

- The deployed Worker is learn-mcp-step-04, with existing independent NOTES KV and AUTH_DB D1 resources bound in wrangler.jsonc. D1 holds auth/membership/rate-limit data; notes stay in KV. CLI-generated migrations 0001_auth.sql and 0002_rate_limit.sql have been applied remotely, and the auth secret is set. Resource IDs and secret values are intentionally not recorded here.
- baseURL is the configured origin and basePath is /api/auth. trustedOrigins permits that origin for browser auth actions. The URL is public configuration; the secret is supplied through bindings. emailAndPassword is enabled with minimum length 12. No external identity provider, mail service or SSO was added.
- UUID IDs and the first-session hook create a personal company with an admin membership. The organization plugin permits member/admin roles, enforced by its member/invitation hooks.
- jwt() provides encrypted signing keys. disabledPaths ["/token"] and disableSettingJwtHeader prevent the separate session-JWT endpoint/header. The resource route additionally requires at+jwt after signature verification. Issuer, expiry, audience, azp and mcp:tools scope are verified.
- postLogin validates a current company membership and asks multi-company users to choose a company. consentReferenceId binds authorization to that choice; signed custom claims carry internal user/company IDs. Roles and membership come from D1 each request, and the admin handler checks again on every call. No tool argument supplies identity.
- scopes and clientRegistrationDefaultScopes remain openid, profile, email, offline_access and mcp:tools. refreshTokenReuseInterval is 0 for strict refresh-token rotation. General rate limits remain 100/minute and sign-in/sign-up limits 5/minute, stored in D1.
- Every note key/list prefix is org:<orgId>:user:<userId>:note:. Note resources and summarize_notes remain protected. Global resource change broadcasts were removed earlier to avoid cross-user activity disclosure; clients explicitly refresh resource lists.
- Browser origins are an exact allowlist, data responses are no-store, and sign-in/consent/company pages use CSP nonces and text-only client labels. No IP-derived authorization, credential logging or token passthrough was introduced.
- The Wrangler alias zod/v4 -> zod remains because local startup previously reproduced ZodLazy is not a constructor. It makes the bundle share one Zod runtime.

## Live testing (done by me by hand)

These are my manual test results, separate from the automated local tests:

- MCP Inspector connected through OAuth using DCR and showed 5 tools.
- As user A, I created a note and listed it. list_company_members showed me as admin.
- As user B (a second account), list_notes was empty. get_note with A's note ID returned "No note has that ID". B saw only himself in list_company_members.
- ChatGPT listed A's note. Screenshot: chatgpt.png.
- Claude on the free plan, using automatic registration through DCR, listed and opened A's note after the Claude callback fix and the readable-text fix. Screenshot: claude.png.

## Screenshot evidence

Both clients use the same “Sign in to your notes” form. The two blank sign-in images are identical. The consent screens identify the requesting client and show the permissions before approval.

| Client | Sign-in form | Consent screen | Own notes |
| --- | --- | --- | --- |
| Claude | [Sign in](claude-signin.png) | [Claude approval request](claude-consent.png) | [List and open a note](claude.png) |
| ChatGPT | [Sign in](chatgpt-signin.png) | [ChatGPT approval request](chatgpt-consent.png) | [List notes](chatgpt.png) |

## Reproduce in each client

1. In Claude's Connectors or ChatGPT's Apps, open learn-mcp-step-04 at the URL above. Use an existing test account with a harmless note. Start Connect in a browser profile without a Worker session. If already linked, use the test connection's reconnect option to start OAuth again. A new chat alone can reuse an access token.
2. Capture “Sign in to your notes” before entering credentials. Keep the Worker host and originating client visible together where possible. Save as `claude-signin.png` or `chatgpt-signin.png`. Crop out URL queries, account details, other tabs and chats.
3. Sign in, choose the intended company if prompted, and review “Approve this connection” if shown. Approve only the expected client and return to its chat.
4. Select learn-mcp-step-04 and ask “Use list_notes to show only my saved note titles. Do not create, edit or delete anything.” Compare with the expected test note.

## Known issues

- On the first try, Create account or Sign in sometimes shows "Unauthorized" and works on the second click. Cause not investigated.
- CIMD is not implemented; see "Why DCR, and when to revisit CIMD" above.

## Manual upkeep

Deployment, resource creation/binding, remote migrations and secret setup are already complete. For future private local testing, manage .dev.vars yourself using .dev.vars.example; the agent must not read it. npm run dev intentionally uses loopback/public test bindings. Never use those public test-only credentials for deployment.

For future schema changes: npm run db:generate -- --output ./migrations/0003_describe_change.sql, then npm run db:migrate:local. Review SQL before applying remotely yourself. Review/commit/tag/push manually in GitHub Desktop. Practice answers and project defence remain your own work.

## Files changed

| File | Simple reason |
| --- | --- |
| src/auth.ts | Remove CIMD; enforce callback policy; select only the Cloudflare IP header for rate limiting. |
| src/redirect-policy.ts | Define permitted callbacks, including Claude's exact OAuth callback. |
| src/index.ts | Return readable tool results in text and use legacy stateless compatibility for Inspector. |
| src/cimd-fetch.ts (deleted) | Remove the unsupported custom metadata transport. |
| test/cimd.test.ts (deleted) | Remove tests for the deleted transport. |
| test/dcr.test.ts | Check registration policy, saved-client safety and explicit-IP rate limits. |
| test/auth.test.ts | Check discovery, member text results and current role enforcement. |
| test/oauth-flow.test.ts | Exercise Inspector, both ChatGPT callback forms and Claude; check resource audience and company-preserving refresh. |
| test/legacy.test.ts | Verify older Inspector requests retain token, audience, company and role checks. |
| test/server.test.ts | Check note results in readable text, pagination, empty lists, resources and prompts. |
| package.json | Remove only the two unused direct dependencies. |
| package-lock.json | Record those dependency removals. |
| NOTES.md | Replace the old blocker with the DCR decision, trade-offs, evidence and manual steps. |
| chatgpt.png | Screenshot of the live ChatGPT test. |
| claude.png | Screenshot of the live Claude test. |

The four local OAuth flows in test/oauth-flow.test.ts now exercise the company picker redirect, refusal of a non-member company, selection through Better Auth, fresh consent and the new token's company. Refreshing the original connection still preserves its first company. Type checking passed and all 103 tests in five files passed (82.57s). These local API checks are separate from the manual client evidence above.

## Reflection

- What I learned: The server has to check who is calling on every request, and take the user and company from the token, never from what a tool is told.

- What was hard and how I got past it: Workers couldn't safely fetch ChatGPT's client info, so I switched to DCR with limits on redirect links and sign-ups.

- What I will learn on my own next: How to let a company's staff sign in with their work accounts using Better Auth's SSO plugin.

