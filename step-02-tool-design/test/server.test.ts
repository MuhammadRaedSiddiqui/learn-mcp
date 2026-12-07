import type { CallToolResult } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";

type Reply<T> = { jsonrpc: string; id: number; error?: unknown; result: T };
type Note = { id: string; title: string; content: string; tag?: string; createdAt: string };
type Page = { notes: Omit<Note, "content">[]; nextCursor: string | null };

async function rpc<T>(method: string, params: Record<string, unknown> = {}, id = 1): Promise<T> {
  const response = await exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id, method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "notes-test", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const reply = await response.json<Reply<T>>();
  expect(reply.id).toBe(id);
  expect(reply.error).toBeUndefined();
  return reply.result;
}

function text(result: CallToolResult): string {
  return result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
}

async function call(name: string, args: Record<string, unknown> = {}, id = 1): Promise<CallToolResult> {
  return rpc<CallToolResult>("tools/call", { name, arguments: args }, id);
}

async function read<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await call(name, args);
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toBeDefined();
  expect(text(result)).not.toBe("");
  expect(text(result).length).toBeLessThan(300);
  const output = result.structuredContent as Record<string, unknown>;
  if (name === "create_note" || name === "get_note") {
    expect(Object.keys(output)).toEqual(["note"]);
    return output.note as T;
  }
  return output as T;
}

beforeEach(async () => {
  // The Vitest config disables remote bindings, so this cleans only emulated KV.
  let cursor: string | undefined;
  do {
    const page = await env.NOTES.list({ prefix: "note:", cursor });
    await Promise.all(page.keys.map(({ name }) => env.NOTES.delete(name)));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
});

it("advertises output schemas and the exact annotation hints for all four notes tools", async () => {
  const { tools } = await rpc<{ tools: { name: string; description: string; outputSchema: { type: string; properties: Record<string, unknown>; required: string[] }; annotations: unknown }[] }>("tools/list");
  expect(tools.map(({ name }) => name).sort()).toEqual(["create_note", "delete_note", "get_note", "list_notes"]);
  const fields: Record<string, string[]> = {
    list_notes: ["notes", "nextCursor"], get_note: ["note"], create_note: ["note"], delete_note: ["id", "deleted"],
  };
  for (const tool of tools) {
    expect(tool.description.length).toBeGreaterThan(50);
    expect(tool.outputSchema.type).toBe("object");
    expect(Object.keys(tool.outputSchema.properties).sort()).toEqual([...fields[tool.name]].sort());
    expect([...tool.outputSchema.required].sort()).toEqual([...fields[tool.name]].sort());
    expect(tool.annotations).toEqual({
      readOnlyHint: tool.name === "list_notes" || tool.name === "get_note",
      destructiveHint: tool.name === "delete_note",
      openWorldHint: false,
    });
  }
});

it("creates, reads, lists and deletes a note through separate requests using KV", async () => {
  const note = await read<Note>("create_note", {
    title: " Karachi Foods call ", content: " Send Ali the price list on Friday. ", tag: "follow_up",
  });
  expect(note.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(note.title).toBe("Karachi Foods call");
  expect(note.content).toBe("Send Ali the price list on Friday.");
  expect(note.tag).toBe("follow_up");
  expect(Object.keys(note).sort()).toEqual(["content", "createdAt", "id", "tag", "title"]);
  expect(new Date(note.createdAt).toISOString()).toBe(note.createdAt);
  expect(await env.NOTES.get(`note:${note.id}`, "json")).toEqual(note);
  expect(await read<Note>("get_note", { id: note.id })).toEqual(note);
  const { content: _content, ...summary } = note;
  expect(await read<Page>("list_notes")).toEqual({ notes: [summary], nextCursor: null });
  const deletion = await call("delete_note", { id: note.id });
  expect(deletion.isError).not.toBe(true);
  expect(deletion.structuredContent).toEqual({ id: note.id, deleted: true });
  expect(text(deletion)).toBe(`Deleted note ${note.id}.`);
  expect(await env.NOTES.get(`note:${note.id}`)).toBeNull();
  expect((await read<Page>("list_notes")).notes).toEqual([]);
});

it("reads a note seeded directly in KV rather than relying on server memory", async () => {
  const note: Note = {
    id: crypto.randomUUID(), title: "Customer visit", content: "Discuss new stock.", createdAt: new Date().toISOString(),
  };
  await env.NOTES.put(`note:${note.id}`, JSON.stringify(note));
  expect(await read<Note>("get_note", { id: note.id })).toEqual(note);
});

it("allows untagged notes and accepts maximum title and content lengths", async () => {
  const note = await read<Note>("create_note", { title: "t".repeat(120), content: "c".repeat(5000) });
  expect(note.tag).toBeUndefined();
  expect(note.title).toHaveLength(120);
  expect(note.content).toHaveLength(5000);
});

it("paginates summaries without returning full content or unrelated KV entries", async () => {
  const created = await Promise.all(Array.from({ length: 3 }, (_, i) => read<Note>("create_note", {
    title: `Call ${i}`, content: `Private detail ${i}`,
  })));
  await env.NOTES.put("unrelated", "Not a note");
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await read<Page>("list_notes", { limit: 1, ...(cursor ? { cursor } : {}) });
    expect(page.notes).toHaveLength(1);
    expect(page.notes[0]).not.toHaveProperty("content");
    ids.push(page.notes[0].id);
    cursor = page.nextCursor;
  } while (cursor);
  expect(ids.sort()).toEqual(created.map(({ id }) => id).sort());
  expect(new Set(ids).size).toBe(3);
});

it("defaults to a 20-note page", async () => {
  await Promise.all(Array.from({ length: 21 }, (_, i) => {
    const summary = { title: `Note ${i}`, createdAt: new Date().toISOString() };
    const id = crypto.randomUUID();
    return env.NOTES.put(`note:${id}`, JSON.stringify({ id, ...summary, content: "Details" }), { metadata: summary });
  }));
  const page = await read<Page>("list_notes");
  expect(page.notes).toHaveLength(20);
  expect(page.nextCursor).toEqual(expect.any(String));
});

it("keeps concurrent note creations distinct and persists each result", async () => {
  const notes = await Promise.all(Array.from({ length: 10 }, async (_, i) => {
    const result = await call("create_note", { title: `Account ${i}`, content: `Call details ${i}` }, i + 1);
    expect(result.isError).not.toBe(true);
    const { note } = result.structuredContent as { note: Note };
    expect(note.title).toBe(`Account ${i}`);
    expect(note.content).toBe(`Call details ${i}`);
    expect(await env.NOTES.get(`note:${note.id}`, "json")).toEqual(note);
    return note;
  }));
  expect(new Set(notes.map(({ id }) => id)).size).toBe(10);
});

it.each([
  ["create_note", {}],
  ["create_note", { title: "Call" }],
  ["create_note", { content: "Details" }],
  ["create_note", { title: "  ", content: "Details" }],
  ["create_note", { title: "Call", content: "  " }],
  ["create_note", { title: "t".repeat(121), content: "Details" }],
  ["create_note", { title: "Call", content: "c".repeat(5001) }],
  ["create_note", { title: "Call", content: "Details", tag: "urgent" }],
  ["get_note", {}],
  ["get_note", { id: "not-a-uuid" }],
  ["delete_note", {}],
  ["delete_note", { id: "not-a-uuid" }],
  ["list_notes", { limit: 0 }],
  ["list_notes", { limit: 51 }],
  ["list_notes", { limit: 1.5 }],
  ["list_notes", { cursor: "" }],
  ["list_notes", { cursor: "x".repeat(2049) }],
] satisfies [string, Record<string, unknown>][]) ("validates %s arguments %#", async (name, args) => {
  // Zod provides actionable messages; the SDK returns them as tool error results.
  const result = await call(name, args);
  expect(result.isError).toBe(true);
  expect(text(result)).toContain("retry");
  expect(text(result)).toMatch(/title|content|tag|ID|limit|cursor/i);
  expect((await env.NOTES.list({ prefix: "note:" })).keys).toEqual([]);
});

it.each(["get_note", "delete_note"])("returns an actionable tool error for a missing note in %s", async (name) => {
  const id = crypto.randomUUID();
  const result = await call(name, { id });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  expect(text(result)).toContain("No note has that ID");
  expect(text(result)).toContain(id);
  expect(text(result)).toContain("list_notes");
  expect(text(result)).toContain("retry");
});

it("does not delete an existing note when the supplied ID is invalid", async () => {
  const note = await read<Note>("create_note", { title: "Keep this", content: "Customer detail" });
  const result = await call("delete_note", { id: "invalid" });
  expect(result.isError).toBe(true);
  expect(text(result)).toContain("list_notes");
  expect(await env.NOTES.get(`note:${note.id}`, "json")).toEqual(note);
});

it("returns short readable summaries alongside complete structured notes", async () => {
  const result = await call("create_note", { title: "Account call", content: "x".repeat(5000) });
  expect(result.isError).not.toBe(true);
  const { note } = result.structuredContent as { note: Note };
  expect(note.content).toHaveLength(5000);
  expect(text(result)).toBe(`Created note "Account call" (${note.id}).`);
  const retrieved = await call("get_note", { id: note.id });
  expect(retrieved.structuredContent).toEqual({ note });
  expect(text(retrieved)).toBe(`Retrieved note "Account call" (${note.id}).`);
  const listed = await call("list_notes");
  expect(text(listed)).toBe("Found 1 note.");
  expect(listed.structuredContent).toEqual({
    notes: [{ id: note.id, title: note.title, createdAt: note.createdAt }], nextCursor: null,
  });
});
