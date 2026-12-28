https://learn-mcp-step-18-production.himoshi052.workers.dev/mcp

# Step 18 notes

Staging: https://learn-mcp-step-18-staging.himoshi052.workers.dev/mcp

## Where it runs

- Step 18 runs in a second, throwaway Cloudflare account. My first account hit Cloudflare's limit of 10 Hyperdrive configs, because steps 13 to 17 use two each. Steps 1 to 17 stay live in the first account.
- Staging and production have separate Workers, D1, KV, queues, Hyperdrive configs and Neon branches (step-18-staging, step-18-production). Nothing is shared between them.

## What I tested

- Staging: the smoke test and the cross-tenant test. Each company can read its own order and is refused the other company's order.
- Production: scripts/live-test.mjs IS committed. It is a helper I used to sign in with OAuth (PKCE) in my browser and run the smoke and isolation tests against production. It holds no secrets, keeps tokens in memory only, and calls only the production host. 31 tools, order 701 allowed, order 801 refused, and 0 responses of HTTP 503 or Error 1102 in 25 requests.
- ChatGPT and Claude, both on the production server. Screenshots: chatgpt.png and claude.png. Order 801 is refused in both.

## How to run the local checks

Install dependencies with `npm ci`, then run the following from the Step 18 folder.

- `npm run typecheck`
- `npm test`
- `bash scripts/check-architecture.sh` (requires Git Bash on Windows)
- `npm run eval:retrieval` defaults to the test embedder when `EMBEDDER` is unset. Set `EMBEDDER=test` explicitly if another value is already set.
- `npm run evals` defaults to offline mode. The `--offline` flag is optional.

The tests and retrieval check use disposable local databases and the test embedder. The offline evals check local prompts against the saved tool schemas. Both offline evaluation commands make no remote calls.

The offline evals can create manual-evaluation template files, so run them in a working copy or check `git status` afterwards.

Windows PowerShell 5.1 drops the flag in `npm run <script> -- --flag`. Call Node directly to make the offline settings explicit.

```powershell
$env:EMBEDDER = 'test'
node scripts/eval-retrieval.mjs
node scripts/evals.mjs --offline
```

For the live isolation check, use `node scripts/smoke.mjs --isolation`.

## Known issues

- Free plan CPU limit: Cloudflare's metrics showed 8 of 244 invocations (3.3%) failing with a CPU-limit error (Error 1102 or HTTP 503) in the first hours. Follow-up: the Workers Paid plan, or less CPU work in sign-in.
- Policy search: the broad question "What do our policies say about returns?" abstained on production in both ChatGPT and Claude. Two specific questions worked on production in both clients and cited the returns policy: "My customer changed their mind about unused goods. How long have they got to send them back?" (returns, line 1: 30 days from delivery, unused, original packaging, proof of purchase) and "A delivery arrived damaged. What do we need from the customer and how soon?" (returns, line 2: within 48 hours, with photographs, for a replacement). Screenshots: chatgpt-policy.png and claude-policy.png. A likely explanation is that the broad question falls below the similarity cut-off of 0.59, but I did not measure the similarity, so this is a theory. I did not change the threshold or re-embed anything.
- Custom domain not done. The server runs on workers.dev. A custom domain would change the URL and the token audience, so clients would need to reconnect and I would re-run the tests.
- I deployed staging and production from my computer with cf deploy. The GitHub Actions workflow (step-18.yml) is written, but I did not configure its GitHub environments and variables, so I do not have a successful pipeline deploy.
- VERIFICATION.md is not written. I tested at levels 1 and 2 (code and tests), and ran the app by hand in ChatGPT and Claude, but I did not run it with an agent in a real browser or build a business-answer oracle.
- Not done: the staging rollback drill, gradual rollout, and the practice questions. Preview URLs are still on.

Project defence: not recorded. The organisers confirmed it is not graded.

## Reflection

- What I learned: My 25 live tests had no 503 or 1102 errors, but Cloudflare's metrics showed 8 of 244 calls failing, so I need to check both.

- What was hard and how I got past it: I hit Cloudflare's limit of 10 Hyperdrive configs, so I ran Step 18 in a second account and left Steps 1 to 17 live in the first.

- What I will learn on my own next: I want to find out why production said "no matching rules" for the returns question when the policies were there.
