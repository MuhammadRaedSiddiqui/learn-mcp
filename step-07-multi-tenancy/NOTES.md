Live MCP url: https://learn-mcp-step-07.bhairaed636.workers.dev/mcp

## Known issues and limits

- For both bindings, the live tail shows “The sales database connection was interrupted.” after each successful “Tenant database transaction” log. The queries commit and the results are correct. The pg client's error listener in src/postgres.ts logs a socket error while the connection is closing. The planned fix is to set a closing flag before client.end() and log teardown errors at debug level. This fix is still pending.
- I skipped optional per-company single sign-on to save time.
- I tested the shared and enterprise members in ChatGPT. I tested the enterprise admin settings update and the user who belongs to both companies only in MCP Inspector.

## Evidence

- [chatgpt.png](chatgpt.png) shows the enterprise member seeing orders 801–803 and being refused access to shared order 701.
- [chatgpt-shared.png](chatgpt-shared.png) shows the shared member seeing orders 701–703, being refused access to enterprise order 801, and receiving 403 Forbidden on a settings update.
- [claude.png](claude.png) shows the enterprise member seeing orders 801–803 and being refused access to shared order 701.

## Reflection

- What I learned: The company must come from the verified token, not from tool input, so one company can’t see another’s orders.

- What was hard and how I got past it: A “connection interrupted” log kept showing, so I checked that queries still committed correctly and traced it to connection closing (fix still pending).

- What I will learn on my own next: How to set up single sign-on for each company, which I skipped this time to save time.
