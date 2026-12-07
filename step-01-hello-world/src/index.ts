import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer(): McpServer {
  // Each request needs its own server so concurrent requests share no state.
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  server.registerTool(
    "greet",
    {
      description:
        "Only greets a person by name. Use it when someone asks for a friendly greeting addressed to a named person.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
      outputSchema: z.object({ greeting: z.string() }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! It's nice to meet you.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Answers questions about the current time. Use it to get the current date and time in an IANA timezone such as Asia/Karachi; defaults to UTC when omitted.",
      inputSchema: z.object({ timezone: z.string().min(1).max(100).optional() }),
      outputSchema: z.object({ timezone: z.string(), time: z.string() }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ timezone = "UTC" }) => {
      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          dateStyle: "full",
          timeStyle: "long",
        });
      } catch {
        return {
          isError: true,
          content: [{
            type: "text",
            text: `Invalid timezone "${timezone}". Use an IANA timezone such as "Asia/Karachi" or "UTC".`,
          }],
        };
      }

      const time = formatter.format(new Date());
      return {
        content: [{ type: "text", text: `Current time in ${timezone}: ${time}` }],
        structuredContent: { timezone, time },
      };
    },
  );

  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
