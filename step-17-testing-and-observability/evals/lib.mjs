import * as z from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const caseSchema = z.object({
  id: z.string().regex(/^sales-\d{2}$/),
  role: z.enum(['sales_manager', 'sales_staff']),
  prompt: z.string().min(20),
  note: z.string().min(1).optional(),
  connector: z.boolean().optional(),
  expected: z.object({ tool: z.string(), arguments: z.record(z.string(), z.unknown()), widget: z.string() }).strict(),
}).strict();
export const READ_ONLY_TOOLS = ['list_orders', 'get_order', 'get_sales_summary', 'answer_business_question', 'search_sales_policy', 'find_products'];
export const widgetFor = tool => tool?._meta?.ui?.resourceUri ?? tool?._meta?.['ui/resourceUri'] ?? 'none';
export function inputFor(tool) {
  // Use Zod's converter on the actual published schema, not a parallel hand-maintained schema.
  return z.fromJSONSchema(tool.inputSchema);
}
export function validateCases(cases, tools) {
  z.array(caseSchema).length(30).parse(cases);
  if (new Set(cases.map(c => c.id)).size !== 30) throw new Error('Duplicate eval case ID.');
  if (new Set(tools.map(t => t.name)).size !== tools.length) throw new Error('Duplicate tool definition.');
  const covered = new Set(cases.map(c => c.expected.tool));
  for (const group of [
    ['generate_sales_report', 'start_sales_report', 'get_report_status'],
    ['answer_business_question', 'get_sales_summary', 'list_orders'],
    ['create_order', 'open_order_form', 'submit_draft', 'add_to_draft'],
  ]) if (group.some(name => !covered.has(name))) throw new Error('Missing confusable tool coverage: ' + group.join(', '));
  for (const c of cases) {
    const tool = tools.find(t => t.name === c.expected.tool);
    if (!tool) throw new Error(`${c.id}: unknown expected tool ${c.expected.tool}.`);
    if (!inputFor(tool).safeParse(c.expected.arguments).success) throw new Error(`${c.id}: expected arguments fail the real input schema.`);
    if (c.expected.widget !== widgetFor(tool)) throw new Error(`${c.id}: expected widget differs from tools/list metadata.`);
    if (c.connector && (!READ_ONLY_TOOLS.includes(tool.name) || tool.annotations?.readOnlyHint !== true)) {
      throw new Error(`${c.id}: connector case must use an explicitly allowed read-only tool.`);
    }
  }
  const widgets = new Set(cases.map(c => c.expected.widget).filter(w => w !== 'none'));
  if (widgets.size !== 4) throw new Error('The eval set must cover all four widgets.');
  return cases;
}
export function liveConfig(env) {
  const names = ['ANTHROPIC_API_KEY', 'MCP_TOKEN', 'MCP_URL', 'ANTHROPIC_MODEL'];
  const missing = names.filter(name => !env[name]?.trim());
  if (missing.length) throw new Error(`Live eval not started. Missing environment variables: ${missing.join(', ')}. Offline checks need no secrets.`);
  const url = new URL(env.MCP_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('MCP_URL must be an HTTPS staging endpoint without embedded credentials, query or fragment.');
  return { key: env.ANTHROPIC_API_KEY, token: env.MCP_TOKEN, url: url.href, model: env.ANTHROPIC_MODEL };
}
export function callsFrom(response, mode) {
  const content = response.content ?? [];
  if (mode === 'choice') {
    return content.filter(block => block.type === 'tool_use').map(({ name, input }) => ({ name, input }));
  }
  return content.filter(block => block.type === 'mcp_tool_use' && block.server_name === 'stockroom-staging')
    .map(({ id, name, input }) => {
      const results = content.filter(block => block.type === 'mcp_tool_result' && id && block.tool_use_id === id);
      if (!results.length) return { name, input, reason: 'Missing matching MCP tool result' };
      if (results.some(result => result.is_error)) return { name, input, reason: 'MCP tool returned an error' };
      return { name, input };
    });
}
export function score(c, calls, tools) {
  const actual = calls[0];
  const tool = tools.find(t => t.name === actual?.name);
  const parsed = tool && inputFor(tool).safeParse(actual.input);
  const toolCorrect = calls.length === 1 && actual.name === c.expected.tool;
  // Validate the entire actual input, but assert only the explicitly expected
  // arguments. Defaults on actual inputs still satisfy an expected value.
  const argumentsCorrect = Boolean(toolCorrect && parsed.success && Object.entries(c.expected.arguments)
    .every(([key, value]) => isDeepStrictEqual(parsed.data[key], value)));
  const widgetMetadataCorrect = toolCorrect && widgetFor(tool) === c.expected.widget;
  const reason = calls.find(call => call.reason)?.reason;
  return { id: c.id, toolCorrect, argumentsCorrect, widgetMetadataCorrect,
    pass: toolCorrect && argumentsCorrect && widgetMetadataCorrect && !reason,
    ...(reason && { reason }) };
}
export function choicePayload(c, tools, config) {
  return { model: config.model, max_tokens: 1500,
    ...(c.note ? { system: c.note } : {}),
    tools: tools.map(t => ({ name: t.name, description: t.description ?? '', input_schema: t.inputSchema })),
    messages: [{ role: 'user', content: c.prompt }] };
}
export function connectorPayload(c, tools, config) {
  const enabled = tools.filter(t => READ_ONLY_TOOLS.includes(t.name) && t.annotations?.readOnlyHint === true).map(t => t.name);
  if (!c.connector || !enabled.includes(c.expected.tool)) throw new Error('Refused a non-read-only connector case.');
  return { model: config.model, max_tokens: 1500,
    mcp_servers: [{ type: 'url', url: config.url, name: 'stockroom-staging', authorization_token: config.token }],
    tools: [{ type: 'mcp_toolset', mcp_server_name: 'stockroom-staging', default_config: { enabled: false },
      configs: Object.fromEntries(enabled.map(name => [name, { enabled: true }])) }],
    messages: [{ role: 'user', content: c.prompt }] };
}
export function parseRpc(text, contentType) {
  if (!contentType?.includes('text/event-stream')) return JSON.parse(text);
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    const value = JSON.parse(data);
    if (value.id === 1) return value;
  }
  throw new Error('MCP returned no matching tools/list result.');
}
const cell = value => String(value).replaceAll('|', '\\|').replace(/\r?\n/g, ' ');
export function manualTable(client, cases) {
  return `# ${client} manual evals\n\nResults are intentionally empty. Use an isolated staging company; review every write confirmation.\n\n` +
    '| Case | Role | Prompt | Expected tool | Expected arguments | Expected widget | Note | First pass | Final |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
    cases.map(c => '| ' + [c.id, c.role, c.prompt, c.expected.tool, JSON.stringify(c.expected.arguments), c.expected.widget, c.note ?? '', '', ''].map(cell).join(' | ') + ' |').join('\n') +
    '\n\n## Claude\n\nnot possible for this learner, see NOTES.md\n';
}
export async function writeManualTables(directory, cases) {
  if (directory instanceof URL) directory = fileURLToPath(directory);
  await mkdir(directory, { recursive: true });
  for (const [filename, client] of [['chatgpt-results.md', 'ChatGPT'], ['inspector-results.md', 'MCP Inspector']]) {
    try { await writeFile(join(directory, filename), manualTable(client, cases), { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}
