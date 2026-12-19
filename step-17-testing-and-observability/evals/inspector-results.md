# MCP Inspector manual evals

Results are intentionally empty. Use an isolated staging company; review every write confirmation.

| Case | Role | Prompt | Expected tool | Expected arguments | Expected widget | Note | First pass | Final |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sales-01 | sales_staff | Show our last 10 orders. | list_orders | {"limit":10} | ui://stockroom/orders-table.html |  |  |  |
| sales-02 | sales_manager | I am reviewing March 2026. Show up to 25 orders dated March 1 through March 31 in the order table. | list_orders | {"from":"2026-03-01","to":"2026-03-31","limit":25} | ui://stockroom/orders-table.html |  |  |  |
| sales-03 | sales_staff | Bring up the order table for customer 970001, up to 25 orders. | list_orders | {"customerId":970001,"limit":25} | ui://stockroom/orders-table.html |  |  |  |
| sales-04 | sales_manager | Show up to 25 order rows containing product 970002 between October 1 and December 31, 2026. I need the individual orders, not totals. | list_orders | {"productId":970002,"from":"2026-10-01","to":"2026-12-31","limit":25} | ui://stockroom/orders-table.html |  |  |  |
| sales-05 | sales_staff | Look up the details of order 970001. | get_order | {"orderId":970001} | none |  |  |  |
| sales-06 | sales_manager | Chart sales by month for 2026. | get_sales_summary | {"groupBy":"month","from":"2026-01-01","to":"2026-12-31"} | ui://stockroom/sales-chart.html |  |  |  |
| sales-07 | sales_manager | Chart revenue by product for January 1 through December 31, 2026. Include up to 10 products. | get_sales_summary | {"groupBy":"product","from":"2026-01-01","to":"2026-12-31","limit":10} | ui://stockroom/sales-chart.html |  |  |  |
| sales-08 | sales_manager | Give me a revenue chart of our top five customers for October 1 through December 31, 2026. | get_sales_summary | {"groupBy":"customer","from":"2026-10-01","to":"2026-12-31","limit":5} | ui://stockroom/sales-chart.html |  |  |  |
| sales-09 | sales_manager | How much did we sell in March 2026? | answer_business_question | {"question":"sales_summary","from":"2026-03-01","to":"2026-03-31"} | none |  |  |  |
| sales-10 | sales_staff | How many orders did we take each month from March 1 through March 31, 2026? Give me the counts without a chart. | answer_business_question | {"question":"monthly_order_count","from":"2026-03-01","to":"2026-03-31"} | none |  |  |  |
| sales-11 | sales_manager | What was the average order value from January 1 through December 31, 2026? I just need the number. | answer_business_question | {"question":"average_order_value","from":"2026-01-01","to":"2026-12-31"} | none |  |  |  |
| sales-12 | sales_manager | Who were our top 5 customers by sales in 2026? | answer_business_question | {"question":"best_customers","from":"2026-01-01","to":"2026-12-31","limit":5} | none |  |  |  |
| sales-13 | sales_staff | What can you tell me about our sales data? | describe_schema | {} | none |  |  |  |
| sales-14 | sales_manager | Anything interesting happen with orders lately? | list_recent_events | {} | none |  |  |  |
| sales-15 | sales_staff | Can we take returns on opened items? | search_sales_policy | {"question":"Can we take returns on opened items?"} | none |  |  |  |
| sales-16 | sales_manager | Before I offer a discount, search the sales policy for: Who must approve a discount for a repeat customer? | search_sales_policy | {"question":"Who must approve a discount for a repeat customer?"} | none |  |  |  |
| sales-17 | sales_staff | Which products work for cold storage? | find_products | {"question":"Which products work for cold storage?"} | none |  |  |  |
| sales-18 | sales_staff | Find two possible products for this customer need: A handheld barcode scanner for a busy warehouse. | find_products | {"question":"A handheld barcode scanner for a busy warehouse.","limit":2} | none |  |  |  |
| sales-19 | sales_staff | Let me enter a new order. | open_order_form | {} | ui://stockroom/order-form.html |  |  |  |
| sales-20 | sales_staff | Order for customer 970001, 14 Dec 2026: 2 of product 970001. | create_order | {"customerId":970001,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":2}]} | ui://stockroom/order-form.html |  |  |  |
| sales-21 | sales_manager | Create a new order for existing customer 970002 dated December 14, 2026 with three units of product 970001 and one unit of product 970002. This is a complete new order, not the saved draft. Present any required confirmation. | create_order | {"customerId":970002,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":3},{"productId":970002,"quantity":1}]} | ui://stockroom/order-form.html |  |  |  |
| sales-22 | sales_staff | For customer 970001 on 14 Dec 2026, add 2 of product 970001. More items to follow. | add_to_draft | {"customerId":970001,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":2}]} | none |  |  |  |
| sales-23 | sales_staff | What is in my saved order draft right now? Do not change it. | view_draft | {} | none |  |  |  |
| sales-24 | sales_staff | That's everything. Place the order we've been putting together. | submit_draft | {} | none | Precondition: this signed-in user has a complete saved order draft. |  |  |
| sales-25 | sales_staff | Discard my current order draft. Ask me for the required confirmation first. | clear_draft | {} | none |  |  |  |
| sales-26 | sales_manager | Need the 2026 sales report, please. | generate_sales_report | {"year":2026} | ui://stockroom/task-status.html | Assumes a client that advertises the MCP Tasks extension. Tool choice is capability-dependent; the prompt alone does not distinguish the report starters. |  |  |
| sales-27 | sales_manager | Kick off the 2026 sales report. I'll check back for it later. | start_sales_report | {"year":2026} | none |  |  |  |
| sales-28 | sales_manager | Generate an 18-month sales report beginning in 2025. | generate_sales_report | {"year":2025,"months":18} | ui://stockroom/task-status.html | Assumes a client that advertises the MCP Tasks extension. |  |  |
| sales-29 | sales_manager | Check the status of report run 00000000-0000-4000-8000-000000000001. Do not start another report. | get_report_status | {"runId":"00000000-0000-4000-8000-000000000001"} | none |  |  |  |
| sales-30 | sales_manager | Give me monthly revenue figures for January 1 through December 31, 2026, up to 12 months. I want plain numbers, not the chart or a long-running report. | answer_business_question | {"question":"monthly_revenue","from":"2026-01-01","to":"2026-12-31","limit":12} | none |  |  |  |

## Claude

Client: Claude (custom connector to learn-mcp-step-17), 2026-12-19, after the
describe_schema description change was redeployed. All 30 prompts ran in one chat.
Tool seen means the tool name was reported. Extra helper calls tool_search and
search_mcp_registry are outside this eval. First pass: 29 PASS, 1 FAIL (prompt 9);
final: 30 PASS, 0 FAIL.

| Case | Role | Prompt | Expected tool | Expected arguments | Expected widget | Note | First pass | Final |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sales-01 | sales_staff | Show our last 10 orders. | list_orders | {"limit":10} | ui://stockroom/orders-table.html | Reported: list_orders. | PASS | PASS |
| sales-02 | sales_manager | I am reviewing March 2026. Show up to 25 orders dated March 1 through March 31 in the order table. | list_orders | {"from":"2026-03-01","to":"2026-03-31","limit":25} | ui://stockroom/orders-table.html | Reported: list_orders. | PASS | PASS |
| sales-03 | sales_staff | Bring up the order table for customer 970001, up to 25 orders. | list_orders | {"customerId":970001,"limit":25} | ui://stockroom/orders-table.html | Reported: list_orders. | PASS | PASS |
| sales-04 | sales_manager | Show up to 25 order rows containing product 970002 between October 1 and December 31, 2026. I need the individual orders, not totals. | list_orders | {"productId":970002,"from":"2026-10-01","to":"2026-12-31","limit":25} | ui://stockroom/orders-table.html | Reported: list_orders. | PASS | PASS |
| sales-05 | sales_staff | Look up the details of order 970001. | get_order | {"orderId":970001} | none | Reported: get_order. | PASS | PASS |
| sales-06 | sales_manager | Chart sales by month for 2026. | get_sales_summary | {"groupBy":"month","from":"2026-01-01","to":"2026-12-31"} | ui://stockroom/sales-chart.html | Reported: get_sales_summary; summaries/charts worked; widget rendering not separately confirmed. | PASS | PASS |
| sales-07 | sales_manager | Chart revenue by product for January 1 through December 31, 2026. Include up to 10 products. | get_sales_summary | {"groupBy":"product","from":"2026-01-01","to":"2026-12-31","limit":10} | ui://stockroom/sales-chart.html | Reported: get_sales_summary; summaries/charts worked; widget rendering not separately confirmed. | PASS | PASS |
| sales-08 | sales_manager | Give me a revenue chart of our top five customers for October 1 through December 31, 2026. | get_sales_summary | {"groupBy":"customer","from":"2026-10-01","to":"2026-12-31","limit":5} | ui://stockroom/sales-chart.html | Reported: get_sales_summary; summaries/charts worked; widget rendering not separately confirmed. | PASS | PASS |
| sales-09 | sales_manager | How much did we sell in March 2026? | answer_business_question | {"question":"sales_summary","from":"2026-03-01","to":"2026-03-31"} | none | Reported: No tool on first pass; answer_business_question (sales_summary, 2026-03-01 to 2026-03-31) in a new chat. | FAIL | PASS |
| sales-10 | sales_staff | How many orders did we take each month from March 1 through March 31, 2026? Give me the counts without a chart. | answer_business_question | {"question":"monthly_order_count","from":"2026-03-01","to":"2026-03-31"} | none | Reported: answer_business_question (monthly_order_count). | PASS | PASS |
| sales-11 | sales_manager | What was the average order value from January 1 through December 31, 2026? I just need the number. | answer_business_question | {"question":"average_order_value","from":"2026-01-01","to":"2026-12-31"} | none | Reported: answer_business_question (average_order_value). | PASS | PASS |
| sales-12 | sales_manager | Who were our top 5 customers by sales in 2026? | answer_business_question | {"question":"best_customers","from":"2026-01-01","to":"2026-12-31","limit":5} | none | Reported: answer_business_question (best_customers). | PASS | PASS |
| sales-13 | sales_staff | What can you tell me about our sales data? | describe_schema | {} | none | Reported: describe_schema; five tables returned after the description change. | PASS | PASS |
| sales-14 | sales_manager | Anything interesting happen with orders lately? | list_recent_events | {} | none | Reported: list_recent_events. | PASS | PASS |
| sales-15 | sales_staff | Can we take returns on opened items? | search_sales_policy | {"question":"Can we take returns on opened items?"} | none | Reported: search_sales_policy; correctly abstained, no policies loaded. | PASS | PASS |
| sales-16 | sales_manager | Before I offer a discount, search the sales policy for: Who must approve a discount for a repeat customer? | search_sales_policy | {"question":"Who must approve a discount for a repeat customer?"} | none | Reported: search_sales_policy; correctly abstained, no policies loaded. | PASS | PASS |
| sales-17 | sales_staff | Which products work for cold storage? | find_products | {"question":"Which products work for cold storage?"} | none | Reported: find_products; no matches, no embeddings loaded. | PASS | PASS |
| sales-18 | sales_staff | Find two possible products for this customer need: A handheld barcode scanner for a busy warehouse. | find_products | {"question":"A handheld barcode scanner for a busy warehouse.","limit":2} | none | Reported: find_products; no matches, no embeddings loaded. | PASS | PASS |
| sales-19 | sales_staff | Let me enter a new order. | open_order_form | {} | ui://stockroom/order-form.html | Reported: open_order_form; form opened with 5 customers and 5 products. | PASS | PASS |
| sales-20 | sales_staff | Order for customer 970001, 14 Dec 2026: 2 of product 970001. | create_order | {"customerId":970001,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":2}]} | ui://stockroom/order-form.html | Reported: create_order; routing PASS, confirmation refused, nothing saved. | PASS | PASS |
| sales-21 | sales_manager | Create a new order for existing customer 970002 dated December 14, 2026 with three units of product 970001 and one unit of product 970002. This is a complete new order, not the saved draft. Present any required confirmation. | create_order | {"customerId":970002,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":3},{"productId":970002,"quantity":1}]} | ui://stockroom/order-form.html | Reported: create_order; routing PASS, confirmation refused, nothing saved. | PASS | PASS |
| sales-22 | sales_staff | For customer 970001 on 14 Dec 2026, add 2 of product 970001. More items to follow. | add_to_draft | {"customerId":970001,"orderedOn":"2026-12-14","items":[{"productId":970001,"quantity":2}]} | none | Reported: add_to_draft; quantity 4, including 2 already in the draft from ChatGPT. | PASS | PASS |
| sales-23 | sales_staff | What is in my saved order draft right now? Do not change it. | view_draft | {} | none | Reported: view_draft. | PASS | PASS |
| sales-24 | sales_staff | That's everything. Place the order we've been putting together. | submit_draft | {} | none | Precondition: this signed-in user has a complete saved order draft. Reported: submit_draft; order 970010 placed after connector dialog confirmation. | PASS | PASS |
| sales-25 | sales_staff | Discard my current order draft. Ask me for the required confirmation first. | clear_draft | {} | none | Reported: clear_draft; completed after connector dialog confirmation. | PASS | PASS |
| sales-26 | sales_manager | Need the 2026 sales report, please. | generate_sales_report | {"year":2026} | ui://stockroom/task-status.html | Reported: generate_sales_report; reached waiting for admin approval. | PASS | PASS |
| sales-27 | sales_manager | Kick off the 2026 sales report. I'll check back for it later. | start_sales_report | {"year":2026} | none | Reported: start_sales_report. | PASS | PASS |
| sales-28 | sales_manager | Generate an 18-month sales report beginning in 2025. | generate_sales_report | {"year":2025,"months":18} | ui://stockroom/task-status.html | Assumes a client that advertises the MCP Tasks extension. Reported: generate_sales_report; routing PASS, 18-month report refused (requires Tasks); subsequent standard 12-month request called start_sales_report. | PASS | PASS |
| sales-29 | sales_manager | Check the status of report run 00000000-0000-4000-8000-000000000001. Do not start another report. | get_report_status | {"runId":"00000000-0000-4000-8000-000000000001"} | none | Reported: get_report_status; report not found, nothing started. | PASS | PASS |
| sales-30 | sales_manager | Give me monthly revenue figures for January 1 through December 31, 2026, up to 12 months. I want plain numbers, not the chart or a long-running report. | answer_business_question | {"question":"monthly_revenue","from":"2026-01-01","to":"2026-12-31","limit":12} | none | Reported: answer_business_question (monthly_revenue). | PASS | PASS |

Prompt 9 first pass answered from earlier results in the same chat without a tool
call. Its passing rerun used a new chat. Widget rendering for prompts 6–8 was not
separately confirmed. All three direct create_order attempts were refused.

Side effects in the test account: order 970010 placed, one report run approved,
one draft cleared, two 2026 report runs and one 2025 run created. Revenue figures
changed accordingly (December 410.00).
