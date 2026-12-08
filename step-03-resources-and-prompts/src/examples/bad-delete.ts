import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

// Deliberately poor delete-tool design for comparison only.
// Never import this into the server or register it. It has no KV access.
export const badDeleteExample = {
  name: "do_it",
  inputSchema: z.object({ value: z.string() }),
  handler(_input: { value: string }): CallToolResult {
    // Inert mock: it cannot delete anything.
    return { isError: true, content: [{ type: "text", text: "Failed" }] };
  },
};
