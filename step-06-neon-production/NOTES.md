Live MCP Url: https://learn-mcp-step-06.bhairaed636.workers.dev/mcp

## Production deployment

Wrangler deployed Worker version `b6885739-ebce-4d51-808c-63be26dde684` with the Step 06 auth database and Hyperdrive binding. The public MCP endpoint responded with HTTP 401 and advertised its OAuth metadata. Protected-resource and authorization-server discovery returned the live resource, `mcp:tools`, dynamic client registration, and refresh-token support.

The live MCP Inspector connection and tool discovery passed. The Inspector screenshot shows `learn-mcp-step-06` connected with seven tools. As Company B, `list_orders` returned one seeded order and a cursor. The next call used that cursor and the same customer filter and returned a different order in descending date order. As Company B, `create_order` returned order 201 and one line, and `get_sales_summary` returned January through March 2025 revenue. From unseeded Company A, `create_order` returned the same “Customer not found” response for Company B's customer 1 and missing customer 9999.

The production Hyperdrive dashboard for `learn-mcp-step-06` showed 28 queries in the last 24 hours, including four labeled Cache disabled, with zero cache hits and zero errors.

Claude.ai passed the paging and order-creation checks. `claude.png` shows a cursor-based `list_orders` call returning orders 199 and 198 and `create_order` returning order 202. Claude also returned the monthly revenue totals. For the product-revenue prompt it chose `answer_business_question` and returned units sold, so that screenshot does not verify `get_sales_summary` grouped by product.

ChatGPT passed the paging and order-creation checks. `chatgpt.png` shows orders 202 and 201 on the first page, orders 200 and 199 on the next page, and the creation of order 203. The monthly totals match the Inspector results. The product-ranking prompt returned a units-sold ranking.

## Hyperdrive

Pooling lets short Worker requests reuse a smaller set of open database connections. Every sales transaction sets its company for that transaction only, so the setting expires before the connection returns to the pool. A cache that cannot see the company setting could serve one company another company’s rows, so deployment creates the Hyperdrive configuration with query caching disabled.

The Neon administrative login provisions the application owner and then assumes that owner for migrations and seeds. The application owner is subject to forced RLS, and Hyperdrive connects as the separate connector login.

## Isolation checks

| Planted change | Result on `step-06-dev` |
| --- | --- |
| `WITH CHECK (true)` on the orders policy | The table matrix caught an unexpected insert by Company A for Company B. Rolling back the policy change restored the rejection. |
| `list_orders` queries outside `forTenant` | The tool matrix failed because Company A lost visibility of its own orders. Forced RLS hid the rows when the query had no company. |
| The order query omits its explicit `org_id` predicate | The tool matrix passed because RLS still scoped the query. The query check failed on the missing predicate. |

Local checks passed for a fresh install and an upgrade from the Step 05 schema. The clean Worker suite passed 67 tests, and all three drills produced the expected results. The two query drills ran in disposable copies of the source.

All five migrations applied on `step-06-dev`. Role provisioning and the schema and grants use separate transactions.

`node ./scripts/test.mjs --env-file .env.neon-dev` exited successfully. All 67 Worker tests passed both before the drills and after restoration. The database checks confirmed forced RLS across all six business tables, connector `NOBYPASSRLS`, and the absence of `TRUNCATE` grants, connector schema changes, and accessible unsafe routines or views. The query drills used disposable source copies and the final test run cleaned up its synthetic fixtures.

## Reflection

- What I learned: Row-level security keeps each company’s orders apart even if my query forgets the filter, but Hyperdrive caching must stay off.

- What was hard and how I got past it: My tool tests still passed with the org_id filter removed, so I relied on a separate query check to catch it.

- What I will learn on my own next: I’ll try Neon’s own connection pooler and compare it with Hyperdrive on the same order queries.
