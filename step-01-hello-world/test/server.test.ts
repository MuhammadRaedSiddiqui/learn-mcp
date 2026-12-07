import type { CallToolResult } from "@modelcontextprotocol/server";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

type GreetReply = {
  jsonrpc: string;
  id: number;
  error?: unknown;
  result: CallToolResult;
};

it("keeps 20 concurrent greet responses isolated", async () => {
  // Fixed-width names prevent one name from being a substring of another.
  const names = Array.from({ length: 20 }, (_, i) => `Person-${String(i).padStart(2, "0")}`);

  await Promise.all(names.map(async (name, index) => {
    const id = index + 1;
    const response = await exports.default.fetch("http://localhost/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "greet",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "greet",
          arguments: { name },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "concurrency-test",
              version: "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    const reply = await response.json<GreetReply>();
    expect(reply.jsonrpc).toBe("2.0");
    expect(reply.id).toBe(id);
    expect(reply.error).toBeUndefined();
    expect(reply.result.isError).not.toBe(true);
    expect(reply.result.structuredContent).toEqual({
      greeting: expect.stringContaining(name),
    });
    const text = reply.result.content
      ?.filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("\n");
    expect(text).toContain(name);

    const responseContent = JSON.stringify(reply);
    for (const otherName of names) {
      if (otherName !== name) expect(responseContent).not.toContain(otherName);
    }
  }));
});
