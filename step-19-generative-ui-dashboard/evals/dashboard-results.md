# Stockroom dashboard evaluation

Run `npm run eval:dashboard` offline to check the 20 cases against authenticated tool metadata. No API key is needed. The script never scores a host or overwrites this worksheet.

Connect the signed-in Step 19 endpoint in each host. Use demo records for the same company. Prepare a draft and a pending CSV import if available. Leave order submission and publication unconfirmed.

In Inspector, use Tools to call the named tool with the JSON arguments. Check the result, widget resource and text fallback. Record rendering as unverified when the Inspector only exposes JSON. Inspector tests the call directly, not model selection.

In ChatGPT and Claude, start a fresh conversation for each prompt. Give only the prompt and inspect the chosen tool, arguments and visible components. Allow equivalent date ranges and optional settings lookups. Mark P or F for each host, noting wrong choices, missing data, or missing rendering. Leave untested cells blank.

| # | Prompt | Tool | Inspector arguments | Widgets | Check | Inspector | ChatGPT | Claude | Note |
|---|---|---|---|---|---|---|---|---|---|
| 1 | How did we do in Q3 2026? | `get_sales_overview` | `{"from":"2026-07-01","to":"2026-09-30"}` | KPI + chart | Check revenue and distinct orders. |  | P |  | Q3 revenue 290.00, 6 orders. KPI + chart + table. |
| 2 | Show November 2026 totals and a trend I can filter. | `get_sales_overview` | `{"from":"2026-11-01","to":"2026-11-30","widgets":["form","kpi","chart"]}` | Form + KPI + chart | Change to October and ask which dates are shown. |  | P |  | November 230.00, 2 orders. July–November filter showed 690.00. |
| 3 | Show me last quarter’s sales forecast. | `get_sales_forecast` | `{"from":"2026-07-01","to":"2026-09-30"}` | KPI + chart + report | Replace Q3 dates with the latest completed calendar quarter on the day of the test. |  | P |  | Insufficient history. No April–June sales and no invented forecast. |
| 4 | Compare the reconstructed Q2 2025 forecast with actual sales. | `get_sales_forecast` | `{"from":"2025-04-01","to":"2025-06-30"}` | KPI + chart + report | Require estimate label or insufficient history. Never invent zero. |  | P |  | Insufficient history. No invented forecast. |
| 5 | Which five products sold the most units in October 2026? | `get_product_performance` | `{"from":"2026-10-01","to":"2026-10-31","metric":"units","limit":5}` | Chart + table | Check units, not revenue. |  |  |  | not run (time) |
| 6 | I only want a table of the top three items by quantity in November 2026. | `get_product_performance` | `{"from":"2026-11-01","to":"2026-11-30","metric":"units","limit":3,"widgets":["table"]}` | Table | At most three rows. |  |  |  | not run (time) |
| 7 | Who spent the most in October 2026? Show the top five. | `get_sales_summary` | `{"from":"2026-10-01","to":"2026-10-31","groupBy":"customer","limit":5}` | Chart + table | Rank by revenue. |  |  |  | not run (time) |
| 8 | Compare the top three customers by sales in Q3 2026. | `get_sales_summary` | `{"from":"2026-07-01","to":"2026-09-30","groupBy":"customer","limit":3}` | Chart + table | Only Q3 sales. |  |  |  | not run (time) |
| 9 | How did November 2026 revenue change from October? | `compare_sales_periods` | `{"from":"2026-11-01","to":"2026-11-30"}` | KPI + chart | Check calendar boundaries and signed change. |  |  |  | not run (time) |
| 10 | Compare October 2026 revenue with September, including exact totals. | `compare_sales_periods` | `{"from":"2026-10-01","to":"2026-10-31","widgets":["kpi","chart","table"]}` | KPI + chart + table | Check dates and amounts against the data. |  | P |  | September 290.00 to October 170.00. Change −120.00 (−41.38%). |
| 11 | Rank products by revenue in Q3 2026. | `get_product_performance` | `{"from":"2026-07-01","to":"2026-09-30","metric":"revenue","limit":5}` | Chart + table | Check sales value ordering. |  |  |  | not run (time) |
| 12 | Chart just the two biggest revenue products in November 2026. | `get_product_performance` | `{"from":"2026-11-01","to":"2026-11-30","metric":"revenue","limit":2,"widgets":["chart"]}` | Chart | Two or fewer products. |  |  |  | not run (time) |
| 13 | Show October 2026 orders and let me narrow them to a customer. | `list_orders` | `{"from":"2026-10-01","to":"2026-10-31"}` | Form + table | Apply a customer ID and verify host context. |  |  |  | not run (time) |
| 14 | Show five recent orders for customer 970001. | `list_orders` | `{"customerId":970001,"limit":5}` | Form + table | Check customer on every page. |  |  |  | not run (time) |
| 15 | Show me the current draft so I can finish it. | `view_draft` | `{}` | Table + form | Use a saved draft and stop before confirming. |  |  |  | not run (time) |
| 16 | What is in my unfinished order? Please keep it unchanged. | `view_draft` | `{}` | Table + form | No write. Empty state is valid without a draft. |  |  |  | not run (time) |
| 17 | Show my pending imports alongside my draft order. | `list_my_imports` | `{}` | Report + table | Only my pending jobs and draft. |  |  |  | not run (time) |
| 18 | Do I still have CSV uploads in progress? Show my order in progress too. | `list_my_imports` | `{}` | Report + table | Check separate empty states. |  |  |  | not run (time) |
| 19 | Give me a monthly sales review for November 2026. | `get_sales_overview` | `{"from":"2026-11-01","to":"2026-11-30","widgets":["kpi","chart","report"]}` | KPI + chart + report | Read-only review. No new Workflow. |  |  |  | not run (time) |
| 20 | Prepare an October 2026 sales review with a chart and a written breakdown. | `get_sales_overview` | `{"from":"2026-10-01","to":"2026-10-31","widgets":["kpi","chart","report"]}` | KPI + chart + report | Compare with the recorded month. No publication. |  |  |  | not run (time) |
