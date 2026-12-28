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

## Known issues

- Free plan CPU limit: Cloudflare's metrics showed 8 of 244 invocations (3.3%) failing with a CPU-limit error (Error 1102 or HTTP 503) in the first hours. Follow-up: the Workers Paid plan, or less CPU work in sign-in.
- Policy search: on production, both ChatGPT and Claude answered "no matching rules" to the returns question, although the post-seed check found 3 policies and 6 passages. On staging it worked once in ChatGPT. I did not find the cause.
- Custom domain not done. The server runs on workers.dev. A custom domain would change the URL and the token audience, so clients would need to reconnect and I would re-run the tests.
- I deployed staging and production from my computer with cf deploy. The GitHub Actions workflow (step-18.yml) is written, but I did not configure its GitHub environments and variables, so I do not have a successful pipeline deploy.
- VERIFICATION.md is not written. I tested at levels 1 and 2 (code and tests), and ran the app by hand in ChatGPT and Claude, but I did not run it with an agent in a real browser or build a business-answer oracle.
- Not done: the staging rollback drill, gradual rollout, and the practice questions. Preview URLs are still on.

Project defence: not recorded. The organisers confirmed it is not graded.

## Reflection

- What I learned: My 25 live tests had no 503 or 1102 errors, but Cloudflare's metrics showed 8 of 244 calls failing, so I need to check both.

- What was hard and how I got past it: I hit Cloudflare's limit of 10 Hyperdrive configs, so I ran Step 18 in a second account and left Steps 1 to 17 live in the first.

- What I will learn on my own next: I want to find out why production said "no matching rules" for the returns question when the policies were there.
