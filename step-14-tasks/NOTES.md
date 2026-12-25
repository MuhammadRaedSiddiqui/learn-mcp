# Step 14 NOTES — live URL first

`/mcp` URL: https://learn-mcp-step-14.gfxposting.workers.dev/mcp (deployed 2026-12-12, version 45103e44-c3c4-4d32-a147-b0f9f99a255b)

## Client support

- **Claude chat:** the 12-month fallback (`start_sales_report`, `get_report_status`, `approve_report`) worked. An 18-month `generate_sales_report` was refused with "Reports over 12 months require Tasks support for confirmation", showing this chat did not send the Tasks capability. Screenshot: [claude.png](claude.png).
- **ChatGPT:** the fallback worked. ChatGPT reported that `tasks/get`, `tasks/update` and `tasks/cancel` are not exposed in its tool interface, so this chat does not use Tasks. Screenshot: [chatgpt.png](chatgpt.png).
- **MCP Inspector 2.19.0:** Modern protocol mode with the Tasks extension on can send Tasks calls; live results are below.

## Implementation note: Tasks handlers are custom

The server advertises `io.modelcontextprotocol/tasks`. The custom adapter in `src/tasks.ts` implements the 2026-07-28 design over Workflow status and company-scoped report rows: `tasks/get`, `tasks/update` and `tasks/cancel`, with **no separate `tasks/result`**. `tasks/get` returns the finished tool result inline. A Tasks-capable `generate_sales_report` call immediately returns `resultType: "task"`; other clients use the normal tool path (over 12 months is refused). The code does **not** declare `execution.taskSupport: "required"`. The fallback tools remain available.

## MCP Inspector results (production, 2026-12-12, Inspector v2.19.0)

| Check | Result | Evidence (one line) |
|---|---|---|
| A tools list + TaskStatus widget | PASS | 28 tools incl. all four; `ui://stockroom/task-status.html` loads as `text/html;profile=mcp-app` |
| B 12-mo run to completed | PASS | Handle `68afee7f…` (working/2000); waiting at `await-approval`; approved; done, summary `{year 2026, orders 11, revenue 690.00, products 6, customers 6}` |
| C size gate + confirmation (18 mo) | PASS — live | Standard task → `input_required` → size form confirmed → `working` at `await-approval` → `approve_report` → `completed`; summary `{year 2026, orders 11, revenue 690.00, products 6, customers 6}`. |
| D decline → cancelled | Automated only | Covered in `test/tasks.test.ts`; not tested live. |
| E cancel → cancelled | Automated only | Covered in `test/tasks.test.ts`; not tested live. |
| F unknown ID | Automated only | Covered in `test/tasks.test.ts`; not tested live. |
| G cross-company isolation | Automated only | Covered in `test/tasks.test.ts`; not tested live. |
| H fallback only | PASS | `start_sales_report` → `7b56576b…`; `get_report_status` → `waiting`/`await-approval`, no task methods used |

Inspector screenshots: [inspector-task-input-required.png](inspector-task-input-required.png), [inspector-task-working.png](inspector-task-working.png), [inspector-task-completed.png](inspector-task-completed.png).

Automated checks passed: **34 task tests; 185 tests in 16 suites overall**, plus typecheck. These used disposable local databases.

## Bugs found while testing

A report finishing between the database-row read and the Workflow-status read could appear failed with "Report completion could not be verified". Workflow instance history proved it completed successfully. Fixed by exactly one fresh company-scoped row re-read after observing Workflow completion; regression tests cover the fresh-row outcomes.

## Known limits

- Any member of the same company can read or cancel a colleague's task; the README only requires the company check. Confirmation answers require the starter.
- TaskStatus shows "Input needed" for cancelled or expired size-confirmation tasks because it checks the size-confirm step before terminal status.
- No cleanup of old report rows yet.

## Practice

1-B, 2-D, 3-A, 4-B, 5-C, 6-A, 7-D, 8-C, 9-D, 10-A, 11-D, 12-C, 13-C, 14-B, 15-B.

## Reflection

- What I learned: A long report can run as an MCP task I check with tasks/get, while the old status tools still work in chats without Tasks.

- What was hard and how I got past it: A finished report could show as failed, so I re-read the database row once after the Workflow said it was done.

- What I will learn on my own next: How to let only the person who started a task, not any coworker, read or cancel it.
