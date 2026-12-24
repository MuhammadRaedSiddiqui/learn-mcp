# Step 04 progress

Live /mcp URL: https://learn-mcp-step-04.bhairaed636.workers.dev/mcp

## Current status

2026-12-08: completed the approved DCR-only change locally. The former CIMD transport blocker is removed. No separate service was built and nothing was deployed. Real ChatGPT sign-in remains a manual check against a future deployed Worker.

The user's approved DCR-only instruction overrides the README's preferred CIMD configuration. The README and all other bootcamp-owned files remain unchanged.

2026-12-08: changed legacy to "stateless" so Inspector v2.18 can use MCP 2025-11-25, matching Step 03's compatibility mode while retaining token, audience and company checks; the Step 04 README does not require "reject".

## Why DCR, and when to revisit CIMD

Better Auth requires a CIMD transport that resolves the hostname once, rejects special-use addresses, pins the approved address, preserves TLS hostname verification and refuses redirects. Checking DNS and then calling ordinary fetch is explicitly insufficient. Workers blocks outbound TCP connections to Cloudflare IPs, including ChatGPT's current addresses. That made the former direct-TLS implementation unsuitable for deployed ChatGPT CIMD.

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
- Before registration, every redirect URI must match either https://chatgpt.com/connector/oauth/<id> (one nonempty ID segment), https://chatgpt.com/connector_platform_oauth_redirect, or an HTTP callback on exactly localhost, 127.0.0.1 or [::1]. ChatGPT callbacks accept no extra port, query or fragment. Credentials, fragments, lookalike hosts, alternate IP spellings and mixed allowed/disallowed lists are refused. Supplied logout redirect lists follow the same policy.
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

## Verification: actual output

Commands were run inside step-04-auth/ with no secret-file loading.

### npm install

```text
npm install --fetch-timeout=20000 --fetch-retries=1 --no-audit --no-fund
removed 2 packages in 5s
(exit 0)
```

### Type check

```text
> learn-mcp-step-04@0.1.0 typecheck
> node scripts/local.mjs types && tsc
Runtime types generated.
Types written to worker-configuration.d.ts
(exit 0; tsc produced no errors)
```

### Tests

```text
> learn-mcp-step-04@0.1.0 test
> vitest run
Test Files  4 passed (4)
     Tests  84 passed (84)
  Duration  47.12s
```

Tests cover allowed/refused registration, mixed lists, unsafe saved clients, exact registered-callback matching, registration rate limits, metadata without CIMD and with registration/S256, and three complete DCR -> authorize -> token -> /mcp -> refresh flows (Inspector and both ChatGPT callback forms). Earlier user/company isolation, resource, prompt, role/demotion/removal, missing-token discovery, invalid signature, issuer, audience, expiry and token-type tests still pass. Company claims stay bound through refresh even when the browser session changes company.

### Secret-pattern check

```text
Scanned 122 tracked and Step 04 text files; excluded 1 secret-like filenames without reading them.
Secret-pattern findings: 0. No values printed.
```

This bounded scan cannot prove the absence of every possible credential format. New source contains placeholders and explicitly test-only credentials. The tests use explicit emulated bindings; local Wrangler scripts use test/local.public.env and do not load .dev.vars or implicit .env files.

## Other retained configuration

- The Worker is learn-mcp-step-04, with independent NOTES KV and AUTH_DB D1 bindings. Resource IDs are still placeholders. D1 holds auth/membership/rate-limit data; notes stay in KV. Existing CLI-generated migrations 0001_auth.sql and 0002_rate_limit.sql remain; this change needs no schema migration.
- baseURL is the configured origin and basePath is /api/auth. trustedOrigins permits that origin for browser auth actions. The URL is public configuration; the secret is supplied through bindings. emailAndPassword is enabled with minimum length 12. No external identity provider, mail service or SSO was added.
- UUID IDs and the first-session hook create a personal company with an admin membership. The organization plugin permits member/admin roles, enforced by its member/invitation hooks.
- jwt() provides encrypted signing keys. disabledPaths ["/token"] and disableSettingJwtHeader prevent the separate session-JWT endpoint/header. The resource route additionally requires at+jwt after signature verification. Issuer, expiry, audience, azp and mcp:tools scope are verified.
- postLogin validates a current company membership and asks multi-company users to choose a company. consentReferenceId binds authorization to that choice; signed custom claims carry internal user/company IDs. Roles and membership come from D1 each request, and the admin handler checks again on every call. No tool argument supplies identity.
- scopes and clientRegistrationDefaultScopes remain openid, profile, email, offline_access and mcp:tools. refreshTokenReuseInterval is 0 for strict refresh-token rotation. General rate limits remain 100/minute and sign-in/sign-up limits 5/minute, stored in D1.
- Every note key/list prefix is org:<orgId>:user:<userId>:note:. Note resources and summarize_notes remain protected. Global resource change broadcasts were removed earlier to avoid cross-user activity disclosure; clients explicitly refresh resource lists.
- Browser origins are an exact allowlist, data responses are no-store, and sign-in/consent/company pages use CSP nonces and text-only client labels. No IP-derived authorization, credential logging or token passthrough was introduced.
- The Wrangler alias zod/v4 -> zod remains because local startup previously reproduced ZodLazy is not a constructor. It makes the bundle share one Zod runtime.

## Manual steps

No deployment, secret put, resource creation, remote migration or Git write command has been run. Never deploy the public test-only secret. If your D1 free-plan database limit has been reached, consult ../docs/costs-and-cleanup.md before creating another database.

When you choose to prepare deployment, run these yourself from step-04-auth/:

```powershell
npx wrangler kv namespace create learn-mcp-step-04-notes
npx wrangler d1 create learn-mcp-step-04-auth
```

Replace the placeholder resource IDs in wrangler.jsonc with the returned Step 04 IDs. Set BETTER_AUTH_URL in Wrangler vars to your actual Step 04 HTTPS Worker origin. Generate a new random secret of at least 32 characters privately. For private local testing, create .dev.vars yourself using .dev.vars.example; the agent must not read it. npm run dev intentionally uses loopback/public test bindings instead.

Only you run the remote commands:

```powershell
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler d1 migrations apply learn-mcp-step-04-auth --remote
npx wrangler deploy
```

Connect MCP Inspector and ChatGPT to the deployed /mcp URL. Copy the exact production redirect URI from ChatGPT's connection management page; it must match one of the allowed forms. With CIMD absent, ChatGPT should use the advertised DCR endpoint. Complete sign-in/company selection/consent and verify the actual deployed connection. Claude account work is skipped.

For future schema changes: npm run db:generate -- --output ./migrations/0003_describe_change.sql, then npm run db:migrate:local. Review SQL before applying remotely yourself. Review/commit/tag/push manually in GitHub Desktop. Reflection, practice answers and project defence remain your own work.

## Files changed for the DCR-only revision

| File | Simple reason |
| --- | --- |
| src/auth.ts | Remove CIMD; enforce callback policy; select only the Cloudflare IP header for rate limiting. |
| src/redirect-policy.ts | Define the permitted ChatGPT and loopback callback forms. |
| src/cimd-fetch.ts (deleted) | Remove the unsupported custom metadata transport. |
| test/cimd.test.ts (deleted) | Remove tests for the deleted transport. |
| test/dcr.test.ts | Check registration policy, saved-client safety and explicit-IP rate limits. |
| test/auth.test.ts | Check that discovery advertises DCR/S256 and not CIMD. |
| test/oauth-flow.test.ts | Exercise Inspector and both ChatGPT callback flows; check resource audience and company-preserving refresh. |
| package.json | Remove only the two unused direct dependencies. |
| package-lock.json | Record those dependency removals. |
| NOTES.md | Replace the old blocker with the DCR decision, trade-offs, evidence and manual steps. |

Worker binding types were regenerated by typecheck. No bootcamp-owned file, other step, remote resource or separate fetch service was changed.

## Reflection

- What I learned: The server has to check who is calling on every request, and take the user and company from the token, never from what a tool is told.

- What was hard and how I got past it: Workers couldn't safely fetch ChatGPT's client info, so I switched to DCR with limits on redirect links and sign-ups.

- What I will learn on my own next: How to let a company's staff sign in with their work accounts using Better Auth's SSO plugin.

