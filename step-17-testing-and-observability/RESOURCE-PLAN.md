# Step 17 resource plan

Status: local copy only. No account commands, resource creation, remote migrations,
tooling migration, or deployment is authorized by the plain-copy approval.
Resource identifiers are placeholders. Earlier steps' resources must never be used.

| Resource | Proposed Step 17 name | Count |
| --- | --- | --- |
| Worker | learn-mcp-step-17 | 1 |
| D1 / AUTH_DB | learn-mcp-step-17-auth | 1 |
| KV / TENANT_KV | learn-mcp-step-17-tenants | 1 |
| Neon branch | step-17, cloned from the recorded Step 16 branch | 1 |
| Hyperdrive / HYPERDRIVE | learn-mcp-step-17-shared, neondb, query caching off | 1 |
| Hyperdrive / HYPERDRIVE_ENTERPRISE | learn-mcp-step-17-enterprise, stockroom_enterprise, query caching off | 1 |
| Queues | learn-mcp-step-17-order-imports; learn-mcp-step-17-order-imports-dlq; learn-mcp-step-17-events; learn-mcp-step-17-events-dlq | 4 |
| Workflow / SALES_REPORT | learn-mcp-step-17-generate-sales-report | 1 |
| Durable Objects | UserState / USER_STATE; CompanyEvents / COMPANY_EVENTS, independent namespaces in this Worker | 2 |
| Rate limit | MCP_RATE_LIMIT, proposed namespace 17171214, availability unverified | 1 |
| Platform service | Workers AI / AI | 1 binding |
| Cron | * * * * *, on Step 17 only | 1 |

Keep the inherited SQL migration files byte-for-byte. Migration 021 establishes
Step 17 grants and revokes the Step 16 connector's business access inside the new
branch only. Runtime bootstrap uses learn_mcp_step_17_owner,
learn_mcp_step_17_connector, and learn_mcp_step_17_outbox. No SQL is run remotely
without separate approval. Existing two cloned databases are retained.

## Free-plan capacity

Official documentation checked 2026-12-14. Free account limits:

- [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/limits/):
  10 configured databases per account. Need 2 unused slots (at most 8 used).
- [Queues](https://developers.cloudflare.com/queues/platform/limits/):
  10,000 queues per account. Need 4 unused slots (at most 9,996 used).
- [D1](https://developers.cloudflare.com/d1/platform/limits/):
  10 databases per account. Need 1 unused slot (at most 9 used).

These are resource-count limits, not usage allowances. Actual account usage has
not been queried. No account command is authorized at this checkpoint.

## Manual steps and approval gates

1. Review and commit this plain copy in GitHub Desktop.
2. The plain copy was committed and the tooling migration was separately approved.
   Review the local conversion changes and validation evidence in NOTES.md.
3. Separately approve account preflight, resource creation and remote migrations.
   No paid-plan change, deletion or reuse of an earlier resource is authorized.
4. Privately create fresh auth secrets and Step 17 migration credentials. The agent
   never reads private files or collects values. Only placeholder names are committed.
5. Run eventual credential-bearing Hyperdrive commands yourself, with caching off.
6. Upload BETTER_AUTH_SECRET and REQUEST_STATE_HMAC_KEY yourself when deployment
   is separately approved. Create fresh throwaway users and companies and sign
   in through Inspector and ChatGPT; never share passwords or tokens in chat.
7. Complete manual evals, screenshots, reflection, commit/tag/push and submission.

The tooling now uses cf and Cloudflare's Vite plugin. Database, seed, embedding
and provisioning commands default to local execution or a dry run before private
files are opened. The operator's --execute-remote acknowledgement is required
for remote entrypoints and never substitutes for separate chat approval. The
legacy auth-migrate-remote.mjs filename now runs only local D1 migrations with
--dir ./migrations --local. Hyperdrive credential-bearing creation remains a
manual step; no connection string is constructed or printed by provisioning.

No resource creation, account access, remote migration or deployment was run.
