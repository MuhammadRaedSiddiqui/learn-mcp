# Step 14 NOTES — live URL first

`/mcp` URL: https://learn-mcp-step-14.gfxposting.workers.dev/mcp (deployed 2026-12-12, version d3f7ad06)

## Client support

- **Claude (claude.ai / Claude Desktop):** not tested, no Claude plan. The step README notes Tasks is GA in Claude/Claude Code for Pro, Max and Ultra plans since 2026-11-24 and still rolling out to Team and Enterprise. This server's step 13 fallback tools (`start_sales_report`, `get_report_status`, `approve_report`) keep working where Tasks is unavailable.
- **ChatGPT (custom MCP server):** not tested. Per the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix), ChatGPT's Tasks cell has no support mark (only Skills-partial and Events-webhook are marked), so ChatGPT use goes through the fallback tools until that changes.
- **MCP Inspector:** test plan in final report (start, progress, result, cancel, input_required → tasks/update, foreign task ID refused).

## Implementation note: Tasks handlers are custom

The installed SDK (`@modelcontextprotocol/server` 2.4.0) exports Task types (`Task`, `TaskStatus`, `CreateTaskResult`, `GetTaskRequest`, `CancelTaskRequest`, `ToolExecution.taskSupport`) but has **no Tasks helper** (no task store, no `registerTask`). The `tasks/get`, `tasks/update`, `tasks/cancel` (and `tasks/result`) handlers in this step are implemented per the [Tasks spec](https://modelcontextprotocol.io/extensions/tasks/overview) on top of the Cloudflare Workflow instance status and the Neon `sales.report_runs`/`sales.reports` rows — never in-memory state. `generate_sales_report` declares `execution: { taskSupport: "required" }` using the SDK's real `ToolExecution` field.

## MCP Inspector results (production, 2026-12-12, Inspector v2.19.0)

| Check | Result | Evidence (one line) |
|---|---|---|
| A tools list + TaskStatus widget | PASS | 28 tools incl. all four; `ui://stockroom/task-status.html` loads as `text/html;profile=mcp-app` |
| B 12-mo run to completed | PASS | Handle `68afee7f…` (working/2000); waiting at `await-approval`; approved; done, summary `{year 2026, orders 11, revenue 690.00, products 6, customers 6}` |
| C size gate (18 mo) | Not testable | Not testable on the live server: Inspector v2.19.0 cannot send tasks/* methods. Covered by test/tasks.test.ts (7 tests: foreign task ID same as unknown ID, cancel, removal during input_required, decline, accept). |
| D decline → cancelled | Not testable | Not testable on the live server: Inspector v2.19.0 cannot send tasks/* methods. Covered by test/tasks.test.ts (7 tests: foreign task ID same as unknown ID, cancel, removal during input_required, decline, accept). |
| E cancel → cancelled | Not testable | Not testable on the live server: Inspector v2.19.0 cannot send tasks/* methods. Covered by test/tasks.test.ts (7 tests: foreign task ID same as unknown ID, cancel, removal during input_required, decline, accept). |
| F unknown ID | Not testable | Not testable on the live server: Inspector v2.19.0 cannot send tasks/* methods. Covered by test/tasks.test.ts (7 tests: foreign task ID same as unknown ID, cancel, removal during input_required, decline, accept). |
| G cross-company + enterprise run | Not testable | Not testable on the live server: Inspector v2.19.0 cannot send tasks/* methods. Covered by test/tasks.test.ts (7 tests: foreign task ID same as unknown ID, cancel, removal during input_required, decline, accept). |
| H fallback only | PASS | `start_sales_report` → `7b56576b…`; `get_report_status` → `waiting`/`await-approval`, no task methods used |

Inspector limitation (verified three ways: UI has no Tasks panel, CLI one-shot list omits `tasks/*`, client matrix shows no Inspector Tasks mark): it cannot send `tasks/get`, `tasks/update` or `tasks/cancel`. Task-lifecycle transitions are instead proven by `test/tasks.test.ts` (7/7, same code as deployed) and by the fallback tools above.

## Practice

Practice: (answering after the build, before opening the answers)

## Reflection

### What I learned

### What was hard and how I got past it

### What I will learn next on my own
