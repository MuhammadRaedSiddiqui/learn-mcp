Live MCP Url: https://learn-mcp-step-19.himoshi052.workers.dev/mcp

## What I built

I built a sales dashboard that lets the model choose a tool and combine approved KPI cards, charts, tables, filters and reports. The server validates the layout and uses the signed-in company to select the database and restrict the rows each user can see.

## What worked

ChatGPT chose `get_sales_overview` for Q3 2026 and showed 290.00 from six orders in a KPI, chart and table layout. Asking for a filter changed the layout. November showed 230.00 from two orders, and widening the range to July–November showed 690.00.

For a month-to-month comparison, ChatGPT chose `compare_sales_periods`. Revenue fell from 290.00 in September to 170.00 in October, a drop of 120.00 (41.38%).

Both forecast questions returned insufficient history without inventing figures. The Q3 estimate needed April–June sales, which the demo data lacked.

Both admins passed the Inspector isolation checks. Their totals were identical, so the useful evidence was which orders each could see. Shared had orders 701–703 and Enterprise had 801–803. Each admin’s lookup of the other company’s test order was refused.

## Where a fixed UI would help

For a recurring sales review, I’d keep the same metrics, dates and chart positions each month so changes are easy to spot. A fixed forecast screen could show which months are missing and disable unavailable periods before someone requests an estimate.

## Limits

I ran five of the 20 ChatGPT prompts. The other 15 were untested for time. The forecast is a reconstructed estimate based on the previous three months. These tests covered missing history only, so they do not establish forecast accuracy.

I saved [ChatGPT](chatgpt.png) and [Claude](claude.png) screenshots from the same prompts. The screenshots document examples, not a full cross-host evaluation.

## Reflection

- What I learned: The model can build a different sales screen from a plain request, while the server checks the layout and limits the data to what each user can see.

- What was hard and how I got past it: Both admins had the same totals, so I checked which order numbers each one could see to show the companies were kept apart.

- What I will learn on my own next: I'll run the other 15 prompts and learn how to test forecast accuracy with enough past sales data.