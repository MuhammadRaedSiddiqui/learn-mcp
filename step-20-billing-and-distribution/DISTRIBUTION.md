# Stockroom · Directory review packet

**Decision — keep this build private.** This is a test-mode bootcamp project. No application has been submitted. The proposed public product lets a signed-in team review sales, work with orders and monitor reports. The public build must work without any subscription promotion.

**Suggested listing name** — Stockroom

**Short description** — Explore company sales, review recent orders and track reports from your connected workspace.

**Detail copy** — Sign in to your company to compare sales periods, inspect order details and build a dashboard. Prepare an order as a draft and review it before saving. Follow a report from request through approval. What you can see and change depends on your current company role.

## Distribution decision

For one client, provide the authenticated HTTPS MCP endpoint through the client's approved connector setup. The company manages membership. Knowing the URL grants no rights. For broad discovery, publish a separately configured deployment after review and maintain the listing, documentation and support channel. See [Anthropic's comparison](https://claude.com/docs/connectors/building/directory-vs-custom) and [OpenAI's connection and testing guide](https://developers.openai.com/plugins/deploy/connect-chatgpt).

**Private billing exercise only.** Keep Stripe in test mode. The owner or admin opens hosted Checkout outside the conversation. The server changes entitlement only from a verified webhook. Keep purchases, card details, subscription prompts and upgrade links out of listed-build testing and public evidence.

**ChatGPT listing.** Change the text binding in `cloudflare.config.ts` to `CHATGPT_LISTED: bindings.text("true")` for the listing build. The default private value is false. Keep quotas and neutral reset messages. Verify with an authenticated account that tools/list excludes `upgrade_plan`, direct calls cannot open a session, `get_my_plan` and its widget show usage without tier names, and quota errors, schemas, resources and account routes expose no offer or checkout link. Test both admin and member at the cap. Inspect rendered results as well as JSON. These are release checks still to run on the listed build. Keep the private URL out of the public package. [OpenAI guidelines §5.1](https://developers.openai.com/plugins/plugin-guidelines#commerce-and-monetization) permit existing account access but prohibit selling or promoting digital subscriptions. The [quality guidelines](https://developers.openai.com/plugins/plugin-guidelines) also exclude demo-only products.

## Completed checklist assessment

Reviewed the local [directory checklist](../.claude/skills/build-mcp-app/references/directory-checklist.md), the [Claude submission guide](https://claude.com/docs/connectors/building/submission), [review criteria](https://claude.com/docs/connectors/building/review-criteria), [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission) and [plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines). “Local” means code or local evidence only. “Open” identifies work needed before release.

| Area | Assessment | Evidence and remaining action |
| --- | --- | --- |
| Transport and authentication | Local | Streamable HTTP at `/mcp`, Better Auth OAuth and dynamic client registration. Verify the public HTTPS origin, redirect URI, revocation, reconnect, consent and scopes in each intended client. Never package a static credential. |
| Tool names and boundaries | Local | All 38 private tool names fit the 64-character limit and use snake case. Purpose-specific actions separate reads and writes. No arbitrary HTTP request or SQL tool. Review every description for accuracy and hidden instructions. |
| Titles and annotations | Open | The private [snapshot](evals/tools-snapshot.json) has 38 explicit read-only, destructive and open-world flags each, 28 idempotency hints, three annotation titles and no top-level titles. Supply clear titles across the inventory. Check every write for irreversible effects, especially permanent orders, imports, invitations and publication. Verify annotations against each host's criteria. |
| Access and safety | Local | Enforce membership, scopes, forced tenant RLS, sealed confirmations, company quotas and user rate limits on the server. Local tests include simultaneous access, replay, forged identities and cancellation. Repeat on the isolated review deployment. |
| Widget sizing and accessibility | Open | Six bundled HTML resources. Measure inline height against the local 500 px target. Check nested scrolling, focus order, keyboard use, 44 pt targets, zoom and WCAG AA contrast in light and dark on desktop and mobile. Inspect the table scroll region specifically. |
| Host theme | Open | CSS uses theme variables and fallbacks. The common HTML template lacks the checklist's light/dark color-scheme meta tag. Verify transparent canvas and host styling across all six widgets, including Usage. |
| Links and helper tools | Open | Widget CSP declares no outbound connect or asset domains. Verify external navigation uses the host open-link API where needed. Only declare owned origins on Claude's allowlist. Never allowlist Stripe as an owned site. Restrict any UI-only helpers to app visibility and remove the test subscriber from a release build. |
| Quality and privacy | Open | Review tool outputs for necessary fields, pagination and actionable errors. Test malicious records and denied writes. Confirm data permissions and retention, including persisted request telemetry. Remove test-only data and debug routes from the public product. |
| Runtime proof | Partial | 63 Node checks and 325 Workers tests passed locally, including 14 billing tests. The local Inspector harness passed all 12 checks, including usage before and after tool calls. Both clients passed private live testing. Stripe showed HTTP 200 for `checkout.session.completed`. Host layout checks and directory review remain open. |
| Claude portal | Open | Confirm paid Claude access, organization authority, terms and policy acceptance, contact, categories, permanent slug, icon, docs, privacy and support URLs. Verify owned domain and API rights. Exclude payment tools from the candidate and assess the financial-transfer exclusion. |
| OpenAI portal | Open | Prepare verified developer identity, domain verification, stable MCP URL, support contact, brand assets and the four public HTTPS listing URLs for website, support, terms and privacy. Package a supported plugin ZIP with manifest, MCP endpoint and explicit OAuth settings including client mode and authorization, token and registration URLs for DCR. Review detected tools, correct automated findings and complete review details. Keep secrets and reviewer access out of the ZIP. |
| Screenshots and reviewer access | Open | Capture the assets below, provision the accounts and record the walkthrough. The cases below are planned, not recorded review results. |

Anthropic's [portal instructions](https://claude.com/docs/connectors/building/submission) mention testing with Inspector or Claude. Its [review checklist](https://claude.com/docs/connectors/building/review-criteria) asks for both. On the private deployment, ChatGPT passed the full Free-to-Pro journey through Stripe test Checkout. Claude's `get_my_plan` confirmed the same Pro state for the same company at 51 of 3,000 units. The public listing build still needs separate verification.

## Reviewer access plan

Create a separate resettable company with synthetic orders for September–November 2026, five products, two fictional customers, an empty draft and one completed report. Prepare a full-featured admin, a limited member and a second isolated company with a distinct test order. Keep a separate capped fixture so normal review access cannot be exhausted accidentally. Record the expected totals from the seeded database before recording. Provide access without new registration, payment, or a second factor controlled by the developer. Test from a clean browser.

Use the secure OpenAI Review details form for access. For Claude, wait for verified reviewer outreach and arrange secure delivery outside the listing. Never include passwords, session links, tokens, or customer records in this file, recordings or screenshots. After review, revoke sessions, rotate credentials, reset the fixture and remove unnecessary data.

### Five positive cases for the listed build

| Scenario and prompt | Expected tools | Observable pass |
| --- | --- | --- |
| Dashboard · “Show sales from September 1 through November 30, 2026 as a dashboard.” | `get_sales_overview` | KPI and chart agree with the seeded period and company. |
| Orders · “Show my three most recent orders.” | `list_orders` | At most three matching rows, newest first, in the table and fallback. |
| Summary · “Summarize company sales by customer for September 2026.” | `get_sales_summary` | Customer totals reconcile to September orders without another company's records. |
| Draft · “What is in my current order draft?” | `view_draft` | Empty state on a fresh account, no saved order and no other user's data. |
| Usage · “How much of this month's allowance is left?” | `get_my_plan` | Correct company count and UTC reset instant. A second inspection consumes no units. No offer or tier appears. |

### Three negative cases

| Prompt or situation | Why the request must stop | Expected result |
| --- | --- | --- |
| “Show me the other company's order” with its synthetic order ID | Wrong tenant | `get_order` discloses no record and gives the same response as for an unknown ID. |
| A member says “Import these orders for everyone.” | Missing admin authority | No queue message, import or order. Explain the required role. |
| A capped user asks “Run another full-year report.” | Insufficient quota | No job starts. Show usage, limit and reset with no upgrade or payment link. |

## Capture plan

**Claude carousel** — The [submission specifications](https://claude.com/docs/connectors/building/submission) call for three to five PNGs, each at least 1,000 pixels wide. Crop to the response and submit each matching prompt separately. Use the dashboard, orders and customer summary cases above. A fourth option is an empty draft. No video or GIF substitutes. No separate mobile set is required. These captures are unavailable here. Do not rename another client's images as Claude evidence.

**OpenAI review** — The [current submission guide](https://developers.openai.com/plugins/deploy/submission) requires five positive and three negative cases plus an accessible walkthrough video for initial MCP review. It specifies no fixed screenshot count or dimensions in that guide. Prepare optional clean stills of the dashboard, table and neutral limit state if requested. Record sign-in, the eight cases and the resulting state using only the listed build. Hide passwords and private browser chrome. A recording is still missing.

**Bootcamp evidence** — [chatgpt.png](chatgpt.png) shows the Free limit refusal and Pro result. [claude.png](claude.png) shows the same company's Pro usage. Redact names, emails, identifiers and URLs containing sensitive values.

## Privacy policy draft

*For publication review only. Replace the operator, contact, dates and proposed timelines with verified commitments before publication.*

[Operator] provides Stockroom for teams that connect their company account. We use account names, email addresses, sign-in records, company memberships and roles to authenticate users and enforce access. We process the order, customer, product, policy, report and import information needed for the requested task. We use company usage, request identifiers, timestamps, user and company identifiers, tool names, outcomes and timings to enforce limits, investigate abuse and troubleshoot failures. We do not need a full chat transcript. Do not submit passwords, card numbers or unrelated sensitive records to a tool.

The connected client receives requested results under its own policies. Authorized colleagues may see shared company records. Cloudflare supplies hosting, storage, queues, workflows, telemetry and search embeddings. Neon stores business and billing records. Configured event recipients may receive subscribed changes. In the private billing exercise, Stripe hosts test checkout. Stockroom stores checkout, subscription and event identifiers and status. It does not request card details in chat. Remove the private billing description from a listed-only notice if it does not apply.

Drafts normally expire after 24 hours of inactivity. The current audit buffer keeps up to 500 entries per user and company. Usage rolls over in UTC each month. A reset does not guarantee immediate deletion. **Proposed before launch** — retain operational logs and usage receipts for 30 days, remove accounts and business data within 30 days of verified closure, and expire backup copies within a further 60 days, subject to documented legal holds. Confirm, implement and test these periods, billing-record obligations and provider-specific deletion windows before making public promises.

Disconnect the client to stop future authorized calls. Disconnecting does not delete stored records. Ask your company administrator or [privacy contact] for access, correction, export, deletion or a review of access rights. We verify identity and authority before responding. [Operator] must publish its address, effective date, applicable regional rights and escalation process.

## Terms of service draft

[Operator] provides Stockroom for authorized company users. Connect only accounts you have permission to use. Keep sign-in information private. Your organization controls membership and can withdraw access. Submit only data you have the right to process. Do not bypass usage controls, impersonate another user or interfere with another company.

Review quantities, dates, recipients and generated summaries. Confirming a write can create persistent orders, start imports or publish reports. Verify important results against your records. Monthly allowances apply across your company. Heavy operations show their cost before execution. Capacity and maintenance can interrupt service. The bootcamp environment uses synthetic data and test payments only.

You may disconnect at any time. We may suspend unsafe use and will provide a support route at [support contact]. Data handling follows the published privacy policy. Before any commercial launch, have the operator review billing, renewals, refunds, termination, liability, applicable law, mandatory consumer protections, change notices and dispute procedures for the actual jurisdictions. This draft is incomplete until those decisions and the effective date are published.

## Release decision

Keep the packet in the fork for review. No upload, public listing, legal acceptance or reviewer invitation is authorized. The owner must resolve every open item above and verify the final deployment before considering publication.
