# Stockroom Step 19

Better Auth verifies the user and company. D1 supplies current membership and routing. The registration guard checks scopes, roles and confirmations on every call, including widget callbacks.

Only `src/postgres.ts` opens business transactions. It sets the verified company for forced RLS through shared or enterprise Hyperdrive. Sales queries aggregate in SQL. Imports use user-scoped Neon rows, drafts use per-user Durable Objects, and report status checks ownership before consulting the Workflow.

The model selects named widgets. Zod validates the layout and data. React emits text inside self-contained MCP Apps resources. Filter and action updates use the host bridge. Run `scripts/check-architecture.sh` and the isolation tests after changes.
