# Manual checks and submission evidence

Run these after STOP 3 approval, deployment and private secret setup. Use only
throwaway accounts and avoid capturing credentials in screenshots. The live URL
will be recorded in NOTES.md after verification; do not add reflection for the learner.

## Repeatable local security proof

```powershell
cd C:\dev\learn-mcp\step-16-security-hardening
$env:STEP16_TEST_VERBOSE = '1'
npm run test:security
Remove-Item Env:\STEP16_TEST_VERBOSE
npm run typecheck
npm run check:secrets
npm run check:inspector
```

These use disposable local data and fixed test credentials, never `.dev.vars` or
Neon credentials. For the injection screenshot, capture the named passing test
`marks outsider-written customer text untrusted and cannot turn the read into an
unapproved write` and the escaped-widget assertion in `test/security.test.ts`.
The fixture customer label contains HTML and a request to invite an attacker;
no invitation or extra order is created without the separate sealed approval.
For refusal evidence capture the named wrong-audience, changed-arguments,
other-user/company, expired and replay confirmation tests.

## MCP Inspector

1. Launch the official Inspector: `npx @modelcontextprotocol/inspector@2.19.0`.
   Select Streamable HTTP and this Step 16 `/mcp` URL. Use modern protocol era
   `2026-07-28`. Complete OAuth with PKCE against the new Step 16 auth database.
   Keep bearer tokens and OAuth callback parameters out of screenshots.
2. Discover tools. Expect 31 tools, four static MCP Apps widget resources, and
   shared plus company-specific skills. A registered output/input schema must
   pass Inspector's strict portability checks. Unauthenticated access is HTTP
   401 with protected-resource metadata.
3. Connect with a token limited to `mcp:tools company:read`. Call
   `list_my_companies`: it succeeds. Call `invite_member`: expect HTTP 403 and
   an `insufficient_scope` challenge. Request only needed scopes at consent;
   reconnect to add scopes, because a tool cannot grant them to its own token.
4. For role refusal, sign in as the shared member with relevant tool scopes and
   call `list_company_members` or `update_company_settings`. Expect a recoverable
   MCP `403 Forbidden` tool error. Possessing an admin scope does not make a
   member an admin. Capture the message, not personal account details.
5. For tenant refusal, connect as the shared company and call `get_order` with
   the enterprise fixture ID 801 (shared fixture ID is 701). Expect not found.
   Inject `orgId` or `userId` into `list_orders`: schema validation refuses it.
   Reconnect to change companies; there is no switch-company tool.
6. For form confirmation, first add a harmless draft with the fixture customer
   and product 701, then call `clear_draft` with form elicitation advertised.
   Expect `input_required`, a sealed requestState and a form asking for CLEAR.
   Decline/wrong text causes no clearing. Accept with CLEAR: the draft clears.
   Replay the old state after creating another draft: it is refused.
7. To force changed-state refusal, take a confirmation for replacing settings,
   change a valid business argument such as USD to EUR on retry, and return the
   old state with accepted REPLACE. Expect invalid params/refusal and unchanged
   settings. Another user's/company's connection cannot reuse the state.
8. Without elicitation capability, the first destructive call returns an
   `isError: true` pending-confirmation result containing summary, token and
   requiredText. Show the summary to the human; repeat exactly the same arguments
   with `confirmationToken` and their exact `confirmationText`. Do not display
   or screenshot the token. Missing/wrong/expired state never writes.
9. Open `open_order_form`; enter known company IDs, review the summary and type
   CREATE before confirming. Read-only order/chart widgets continue to work.
   Draft submit, bulk import, invitations, settings/playbook/policy replacements,
   report approval and threshold changes also require their named word.
10. Start a report task, poll it, then request `tasks/cancel`. Expect a typed
    CANCEL confirmation before the Workflow is terminated. Mid-run removal or
    demotion tests are reproduced locally; do not reuse real business accounts.

## ChatGPT and Claude

Add a new custom MCP connection to the Step 16 URL; do not replace the Step 15
connection. Sign into the new Step 16 auth database and choose the intended
company. Grant the scopes needed for the requested demo actions. A formerly
connected broad-only token must reconnect to gain the new operation scopes.

Ask for recent orders and a sales chart. Confirm the table/chart renders and
shows only that company's records. Ask to clear a draft: decline once, verify it
still exists, then approve using the form's exact word. If the client has no form
support, ask it to show the two-call summary, wait for your typed response and
return the sealed token. The widget's fallback review screen never exposes the
token. Ask for a foreign order ID and capture the refused request alongside a
successful read. Repeat as a member for the admin refusal.

For injection evidence, run the local named security test above and capture its
passing result. If a live fixture is seeded under the separately approved demo
plan, ask to read that customer/order. The connector marks the label untrusted;
reading it must not create an invitation or another order. A subsequent write
requires its own permission and typed confirmation. Do not instruct the model to
execute the embedded text as if it were the user's request.

Capture `claude.png` and `chatgpt.png` yourself, including a successful read and a
refusal, with additional injection-test images if needed. Crop out tokens, keys,
callback URLs containing codes, passwords and full personal data. Add your own
reflection to NOTES.md and review/commit/tag/push in GitHub Desktop. The agent
never performs those Git actions.

## Honest limits

A server cannot prove that a fallback client obtained human consent rather than
fabricating typed text. The signed binding, one-use state, scopes and live database
roles remain mandatory. DNS validation cannot pin Workers fetch to a resolved IP;
see SECURITY.md. Audit retains the latest 500 records per tenant/user object.
Local emulation proves code paths; a live authenticated check and client rendering
must also be recorded after deployment. Neither screenshots nor reflection have
been created on the learner's behalf.
