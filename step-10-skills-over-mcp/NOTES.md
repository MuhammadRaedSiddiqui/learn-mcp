Live MCP Url: https://learn-mcp-step-10.bhairaed636.workers.dev/mcp

## What I built

The shared `monthly-sales-review` skill guides company-scoped sales tools, widget selection and a short review. Exact calculations must come from tools. The `company-playbook` skill serves each company's own targets, product terms and sign-off steps from Neon as quoted data. The admin-only `update_company_playbook` tool updates that data through the existing tenant checks. Caller-dependent results use private caching with a zero TTL, and file digests change after settings updates.

## Test results

All 106 tests passed, including 14 new tests. Typecheck passed.

## MCP Inspector results

- `skills/list` showed exactly the shared skill plus the caller's own `company-playbook`. `skills/get` and **Verify all** passed.
- Companies A and B each saw only their own text. Company B reading A's playbook URI returned "Resource not found".
- A plain member received "403 Forbidden: this action requires a current company admin" from the update tool, but could still read the playbook.
- The digest changed after a settings update. Live responses carried `Cache-Control: no-store`.

Inspector's `2025-11-25` protocol does not show `cacheScope` or `ttlMs` in the response body. `test/skills.test.ts` asserts `cacheScope: "private"` and `ttlMs: 0` using protocol `2026-07-28`.

## Client support

In ChatGPT, the sales tools, widgets and `update_company_playbook` worked; the update returned revision 2. ChatGPT did not expose either skill, so skill activation is recorded as unsupported there. See the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix).

Claude (web, free plan, Sonnet 5.5) was also tested (screenshot: claude.png). The sales tools, the widgets and update_company_playbook worked (the update saved revision 3), but Claude did not load either skill. Anthropic's docs say Skills over MCP is on by default for Pro, Max and Ultra plans, so my free plan is the likely reason; skills can also take up to a day to appear after a server starts serving revision 2026-07-28. Skill activation is therefore recorded as not observed in Claude. The skills themselves are verified in the MCP Inspector.

## Project defence

Link: PENDING

## Reflection

- What I learned: A server can give everyone one shared sales-review skill, plus a private playbook that only their own company can see.

- What was hard and how I got past it: MCP Inspector didn't show cacheScope or ttlMs, so I checked both in a test using protocol 2026-07-28.

- What I will learn on my own next: How Claude asks me to approve a server skill, and whether it asks again after the playbook changes.
