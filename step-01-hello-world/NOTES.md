https://learn-mcp-step-01.bhairaed636.workers.dev/mcp

## Run locally

Run commands from `step-01-hello-world/`.

`npm run dev` starts the server at `http://localhost:8787`.
The local MCP URL is `http://localhost:8787/mcp`.

## Test

- `npm test` checks 20 concurrent greeting requests.
- `npm run typecheck` generates Worker types and checks TypeScript.
- Run `npx @modelcontextprotocol/inspector`, open the link it shows, and choose **Streamable HTTP**. Connect to each URL:
  - Local: `http://localhost:8787/mcp`
  - Live: `https://learn-mcp-step-01.bhairaed636.workers.dev/mcp`

In the Inspector, list the tools and call `greet` and `get_time`.

## Deploy

```sh
npx wrangler login
npx wrangler deploy
```

## Tested in

- MCP Inspector, local and live: `inspector.png`.inspector.png shows the live server
- ChatGPT: `chatgpt.png`.

Claude testing was not possible because I have no Claude plan.

## Practice answers

1:B, 2:D, 3:A, 4:D (correct answer is C), 5:A, 6:C, 7:B, 8:D, 9:B, 10:C

## Reflection

What I learned: I built my own MCP server with tools, deployed it to Cloudflare, debugged it with the MCP Inspector, and wrote a test for it.
What was hard: I found it hard to understand the difference between a handler created once at module level and a server created inside a function for each request. Some practice questions were also hard. I got past it by reading relevant lessons provided at start of readme.
What I will learn next: I want to learn how to set up an MCP server for any business, test it, and deploy it somewhere other than Cloudflare.
