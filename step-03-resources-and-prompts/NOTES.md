Live /mcp URL: https://learn-mcp-step-03.bhairaed636.workers.dev/mcp

# Step 03 setup notes

## Starting point

- Copied step-02 source, tests, package manifest and lockfile, TypeScript config, Vitest config, and Wrangler config into this step.
- Step-02 has no `.dev.vars.example` or step-local `.gitignore` to copy.
- Worker, package, lockfile package metadata, and MCP server names are `learn-mcp-step-03`.
- Compatibility date is `2026-12-07`, the UTC date at creation (December 8 locally in Asia/Karachi).
- The existing four notes tools are retained alongside the `note://{id}` resource template and `summarize_notes` prompt.
- No notes, screenshots, local KV state, generated Worker types, dependencies, or secrets were copied from step-02. Earlier steps and bootcamp documentation were left unchanged.

## Independent KV namespace

The learner created `learn-mcp-step-03-notes` manually. Its namespace ID is `8f0de7986e50447e94845f64028c1427`.

`wrangler.jsonc` now has exactly one KV binding, named `NOTES`, pointing to that new namespace. The duplicate `learn_mcp_step_03_notes` binding and the placeholder were removed. No step-02 namespace ID remains, and the Worker name is still `learn-mcp-step-03`. Earlier notes were not migrated. No Cloudflare account changes were made by the coding agent.

## Resources and prompt

`resources/templates/list` advertises `note://{id}`. `resources/list` exposes each saved note's URI, title, and `text/plain` MIME type; `resources/read` returns its content as plain text. Reads use the same KV data as the tools, and unavailable or invalid IDs return the SDK's `ResourceNotFoundError` (`-32602`, with the requested URI). The SDK template listing callback has no pagination input and discards a returned cursor, so this small step walks all KV pages; for a large catalog, use a supported paginated listing implementation rather than an unbounded list.

The server declares `resources.listChanged: true` and calls `handler.notify.resourcesChanged()` only after a successful `create_note` or `delete_note` KV operation. This is a list-change hint, not a per-resource content-update subscription; failed requests do not emit it. KV is eventually consistent, so a notification is not a guarantee that every edge immediately sees the new list.

Notifications reach only clients with a matching open `subscriptions/listen` stream on the same handler because its in-memory notification routing belongs to that handler instance and Worker isolate. This is fine for this step's local demonstration, where clients can refresh the list on demand; it does not promise delivery across isolates or replay after disconnecting.

When sign-in arrives in step 4, every `note://{id}` read must check that the signed-in user owns the note, and a missing or foreign note must look the same.

`summarize_notes` takes an optional tag (`call`, `follow_up`, `meeting`, or `general`). It returns instructions without reading or changing notes itself: browse every `list_notes` page, select matching summaries, read `note://{id}` resources (or use `get_note` when resources are unavailable), then summarize with citations. The instructions treat note text as data and prohibit create/delete calls.

## Prompts versus a skill served over MCP

MCP prompts are user-controlled: a user picks a named workflow in a client menu or command and supplies its arguments, then the client loads its messages through `prompts/get`. They remain in MCP but are rarely used in current integrations because many clients focus their connector UI on tools and do not expose a prompt picker consistently; a prompt cannot make itself run when the model recognizes a relevant task.

In step 10, a skill served over MCP makes a reusable procedure discoverable to a supporting agent through a name and description. The agent can select it when it matches the task, load the full instructions on demand, and fetch supporting files only when needed, rather than loading every procedure up front. This progressive loading and model selection avoid dependence on a client-specific prompt menu and can carry the same procedure across clients that support Skills over MCP; extension support is still rolling out, so it is not a universal client guarantee. Keep ordinary tools available as the baseline.

| Server feature | Primitive | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model chooses page size and cursor to find notes. |
| `get_note` | Tool | The model fetches one structured note by ID, including in clients without resource browsing. |
| `create_note` | Tool | Saving a note changes stored data. |
| `delete_note` | Tool | Deleting a note is a destructive action. |
| `note://{id}` | Resource | A URI identifies saved text that the host can browse and load as context. |
| `summarize_notes` | Prompt | A user selects a reusable message template that directs a read-only summary workflow. |

Suggestion: move the reusable summarization procedure into a model-selectable skill in step 10, while keeping the prompt as an optional user shortcut. Keep `get_note` alongside resources for tool-oriented clients, and keep create/delete as tools because they change data. This step does not implement Skills over MCP.

API references checked: the repository's [resources-and-prompts reference](../.claude/skills/build-mcp-server/references/resources-and-prompts.md), installed `@modelcontextprotocol/server` 2.4.0 declarations and implementation, installed `agents` 0.35.0 MCP server docs, and the [Cloudflare handler notification API](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/#publish-list-and-resource-changes). The installed SDK uses `ResourceTemplate` from `@modelcontextprotocol/server` and a `z.object(...)` prompt argument schema; the older SDK-v1 examples in the reference were not copied.

## How the clients show resources and prompts today

- **MCP Inspector:** I could see the `note://{id}` template, list saved notes as resources, read a note as text, and run `summarize_notes` with and without a tag. A missing note ID gave a clean error. Screenshots: `inspector-resource.png` and `inspector-prompt.png`.
- **ChatGPT (custom MCP server, no authentication):** The connection works and the tools run. ChatGPT listed my saved note (see `chatgpt.png`). I could only see tools; I found no way to attach a resource or pick a prompt.
- **Claude:** I tested the server in Claude using its free custom connector (see `claude.png`). The connection works and the tools run. TODO (you): write what you saw in Claude about resources and the `summarize_notes` prompt, for example "I could only see tools, with no way to attach a resource or pick a prompt."
- **Conclusion:** Clients support resources and prompts unevenly, so every note feature is also reachable through a tool.

## Local verification

- `npm install --fetch-timeout=20000 --fetch-retries=1 --no-audit --no-fund`: passed; installed 196 packages. npm reported a deprecation warning for the transitive `node-domexception` package.
- `npm test`: 27 passed, 1 failed because the first request exceeded the existing 15-second test timeout during local runtime startup.
- `npm test -- --testTimeout=30000`: all 28 tests passed. The copied Vitest config and tests were left unchanged.
- At initial setup, verified that copied code and configuration contained no old Worker name or step-02 KV namespace ID and matched step-02 apart from the intended step identity and namespace changes.
- Verified that protected tracked files and earlier step files are unchanged. The existing untracked step-02 `inspector.png` was left untouched.
- After configuring the new namespace, `npm run typecheck` passed. Its `wrangler types` command regenerated this step's `worker-configuration.d.ts` with the `NOTES: KVNamespace` binding, then TypeScript passed. Wrangler reported a sandbox permission error writing its external log file; type generation and the command still completed successfully with exit code 0.
- After configuring the new namespace, `npm test` passed all 28 tests with the default timeout.

Vitest uses emulated KV with `remoteBindings: false`.

### Resources and prompt verification

- The original 28 tool tests remain passing.
- The expanded `npm test` run passed all 33 tests with the default timeout. New coverage creates, lists, and reads a note resource over MCP; discovers the template and prompt; retrieves the prompt with and without a tag; rejects missing/invalid note IDs and an invalid tag; and receives list-change notifications after creation and deletion.
- The notification test invokes the Worker module within one test I/O context. An initial attempt through the test runner's `exports.default.fetch` RPC proxy hit its cross-request stream I/O restriction; it is not retained as passing end-to-end HTTP-stream coverage. The curl examples supplied in chat are for manual local verification and were not run.
- `npm run typecheck` passed after regenerating Worker types. Following the final stream-test helper adjustment, `tsc --noEmit` also passed. Wrangler reported the same external log-file permission warning during generation, but type generation completed with exit code 0.

## Deployment and review

Deployed to my own Cloudflare account as `learn-mcp-step-03` with `npm run deploy`. The live URL is at the top of this file. After the blank-tag fix I deployed again and rechecked it in the MCP Inspector. I tested in the MCP Inspector, ChatGPT and Claude. I reviewed, committed and pushed in GitHub Desktop.

## Reflection

1. What I learned: Tools are picked by the model, resources by the app or user, and prompts by the user, but not every client shows all three.
2. What was hard and how I got past it: My list-change notification test hit a stream error through the test runner, so I called the Worker inside one test context instead.
3. What I will learn on my own next: I will try turning my summarize_notes steps into a skill served over MCP, so the model can load it when a task needs it.