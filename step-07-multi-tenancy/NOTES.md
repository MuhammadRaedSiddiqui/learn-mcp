https://learn-mcp-step-07.bhairaed636.workers.dev/mcp

## Known issues and limits

- For both bindings, the live tail shows “The sales database connection was interrupted.” after each successful “Tenant database transaction” log. The queries commit and the results are correct. The pg client's error listener in src/postgres.ts logs a socket error while the connection is closing. The planned fix is to set a closing flag before client.end() and log teardown errors at debug level. This fix is still pending.
- I skipped optional per-company single sign-on to save time.
- I have no Claude plan, so claude.png is missing. I tested in MCP Inspector and ChatGPT and will ask the organisers whether they accept this evidence.
- I tested the shared and enterprise members in ChatGPT. I tested the enterprise admin settings update and the user who belongs to both companies only in MCP Inspector.

## Evidence

- [chatgpt.png](chatgpt.png) shows the enterprise member seeing orders 801–803 and being refused access to shared order 701.
- [chatgpt-shared.png](chatgpt-shared.png) shows the shared member seeing orders 701–703, being refused access to enterprise order 801, and receiving 403 Forbidden on a settings update.

## Reflection
TODO: what I learned
TODO: what was hard and how I got past it
TODO: what I will learn next on my own
