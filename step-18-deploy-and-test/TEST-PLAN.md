# Step 18 client checks

Claude clients are unavailable. Record date, commit, environment, role and URL. Connect MCP Inspector over Streamable HTTP and ChatGPT as a custom MCP server. Use fresh sign-ins and dedicated test companies. Start with reads. Use disposable data, confirm writes once, try cancellation and restore settings. Verify an ordinary member cannot perform admin changes.

In Inspector list tools, select the tool with valid inputs and inspect the structured response. Read each linked resource. In ChatGPT enter the same request and record the actual tool. Record pass, fail or unsupported, widget or none, and a cropped screenshot filename. Resource retrieval alone does not prove rendering. Hide private data and credentials.

| Done | Tool | Scenario | Expected widget | Inspector result | Tool chosen | Widget shown | Screenshot | ChatGPT result | Tool chosen | Widget shown | Screenshot |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | add_policy_document | Add a short returns policy | none | | | | | | | | |
| [ ] | add_to_draft | Add two products to my draft | none | | | | | | | | |
| [ ] | answer_business_question | Show top customers | none | | | | | | | | |
| [ ] | approve_report | Approve my completed report | none | | | | | | | | |
| [ ] | bulk_import_orders | Import the sample orders once | none | | | | | | | | |
| [ ] | clear_draft | Clear my draft | none | | | | | | | | |
| [ ] | compare_designs | Compare flat and normalized schemas | none | | | | | | | | |
| [ ] | configure_sales_threshold | Set a sales alert | none | | | | | | | | |
| [ ] | create_order | Create one confirmed order | order-form.html | | | | | | | | |
| [ ] | describe_schema | Show tables and joins | none | | | | | | | | |
| [ ] | event_test_subscriber | Check the event test subscriber | none | | | | | | | | |
| [ ] | find_products | Find a product by name | none | | | | | | | | |
| [ ] | generate_sales_report | Generate a report for 2026 | task-status.html | | | | | | | | |
| [ ] | get_company_settings | Read my company settings | none | | | | | | | | |
| [ ] | get_import_status | Check my saved import ID | none | | | | | | | | |
| [ ] | get_order | Show order 701 | none | | | | | | | | |
| [ ] | get_report_status | Check my saved report run ID | none | | | | | | | | |
| [ ] | get_sales_summary | Chart monthly revenue | sales-chart.html | | | | | | | | |
| [ ] | invite_member | Invite a disposable member | none | | | | | | | | |
| [ ] | list_company_members | List members and roles | none | | | | | | | | |
| [ ] | list_my_companies | List my companies | none | | | | | | | | |
| [ ] | list_orders | List orders and page forward | orders-table.html | | | | | | | | |
| [ ] | list_recent_events | Show recent events | none | | | | | | | | |
| [ ] | open_order_form | Open an order form | order-form.html | | | | | | | | |
| [ ] | remove_member | Remove a disposable member | none | | | | | | | | |
| [ ] | search_sales_policy | Find the new policy with citation | none | | | | | | | | |
| [ ] | start_sales_report | Start a report for 2026 | none | | | | | | | | |
| [ ] | submit_draft | Submit the draft once | none | | | | | | | | |
| [ ] | update_company_playbook | Revise my test playbook | none | | | | | | | | |
| [ ] | update_company_settings | Change and restore company settings | none | | | | | | | | |
| [ ] | view_draft | Show my draft | none | | | | | | | | |
| [ ] | get_order | A requests B’s unique order and vice versa. Own lookups succeed, foreign IDs return Order not found without data. | none | | | | | | | | |

## Widget checks

- [ ] Orders table shows only this company’s rows and paging works.
- [ ] Revenue chart labels and totals agree with the summary.
- [ ] Order form validates quantities, shows confirmation and creates one order.
- [ ] Task status advances to the final report or shows a useful failure.

## Manual evaluation

Use fresh sessions for evals/sales-prompts.json. Compare actual arguments, tool and widget against each expectation. Count passes over total per client and compare with the prior release. Hold approval on regressions or any tenant leak.

| Date and revision | Client | Case | Expected | Actual | Evidence | Result |
|---|---|---|---|---|---|---|
| | | | | | | |
