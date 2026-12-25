Live MCP Url: https://learn-mcp-step-09.bhairaed636.workers.dev/mcp

## Built

OrdersTable is linked to list_orders, SalesChart to get_sales_summary, and OrderForm to open_order_form and create_order. React widgets are bundled as self-contained ui:// HTML resources using the standard MCP Apps APIs. Text summaries and structured data remain available without widgets.

Every tool call verifies the signed-in company's membership. Business data is scoped by org_id and forced Postgres row-level security. Orders and chart groups are capped at 25. Widgets support light/dark themes and loading, empty and error states. Order and Date columns stay on one line and scroll horizontally at narrow widths.

## Deployment

Deployed as learn-mcp-step-09. The unauthenticated /mcp endpoint returned the expected HTTP 401 auth challenge. Version: 23aea0af-7294-4f6a-a158-773086be51f1.

## Testing

Tested in the MCP Inspector, in Claude and in ChatGPT. All three widgets (OrdersTable, SalesChart, OrderForm) rendered in both clients. The form created test orders through the host callback. Screenshots are claude.png and chatgpt.png.

The MCP Inspector confirmed the four tool names, text summaries and structured data from the three read-only tools, and the three ui:// resources with MIME type text/html;profile=mcp-app. The three widgets also rendered in its sandbox. create_order was not called during the Inspector check.

## Demo data

Demo data was added with scripts/seed-step09-demo.mjs for one company ID. All names are fictional. The seed is safe to run twice and uses one tenant-scoped transaction; reserved-ID conflicts roll back without changing existing rows.

## Local verification

Final cleanup: npm run build and npm run typecheck passed. npm test passed all 92 Workers tests across 10 files, plus the offline demo-seed checks. Automated coverage includes authenticated tenant isolation, resource metadata, migration upgrades, and offline demo-seed counts, monthly totals, repeat-run safety and conflict rollback. The final secret scan found no apparent real credentials in 378 tracked and 98 untracked non-ignored text files; 12 env-related files were skipped unread. Private env files remain outside the commit list.

## Practice answers

1 A, 2 B, 3 C, 4 D, 5 A, 6 B, 7 D, 8 C, 9 B, 10 C, 11 D, 12 A, 13 D, 14 C, 15 A

## Reflection

- What I learned: I can link an MCP tool to a React widget with a ui:// resource, and the same widget works in both Claude and ChatGPT.
- What was hard and how I got past it: Fitting the orders table on narrow screens was tricky, so I kept Order and Date on one line and let the table scroll sideways.
- What I will learn on my own next: I want to try Skills over MCP and see how my server can share skills along with its tools.
