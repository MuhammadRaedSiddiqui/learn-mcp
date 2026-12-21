import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { validateCases, liveConfig, choicePayload, connectorPayload, parseRpc, callsFrom, score, writeManualTables } from '../evals/lib.mjs';

// No dotenv loader and no environment files. Network is reachable only in an explicit live mode.
const mode = process.argv[2] ?? '--offline';
try {
  if (!['--offline', '--choice', '--connector'].includes(mode) || process.argv.length > 3) throw new Error('Usage: npm run evals -- [--offline|--choice|--connector]');
  const config = mode === '--offline' ? null : liveConfig(process.env);
  const cases = JSON.parse(await readFile(new URL('../evals/sales-prompts.json', import.meta.url), 'utf8'));
  let tools = JSON.parse(await readFile(new URL('../evals/tools-snapshot.json', import.meta.url), 'utf8'));
  validateCases(cases, tools);
  if (!config) {
    await writeManualTables(new URL('../evals/', import.meta.url), cases);
    console.log(`Offline eval checks passed: ${cases.length} cases, ${tools.length} real tool schemas, four widgets. No network or secrets used.`);
  } else {
    const response = await fetch(config.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${config.token}`,
        'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'step20-evals', version: '1.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } } }) });
    if (!response.ok) throw new Error(`Staging tools/list failed (HTTP ${response.status}); response omitted.`);
    const rpc = parseRpc(await response.text(), response.headers.get('content-type'));
    if (rpc.error || !Array.isArray(rpc.result?.tools) || rpc.result.nextCursor) throw new Error('Staging tools/list failed or was paginated; no API eval was started.');
    tools = rpc.result.tools;
    validateCases(cases, tools);
    const selected = mode === '--connector' ? cases.filter(c => c.connector) : cases;
    const results = [];
    for (const c of selected) {
      const connector = mode === '--connector';
      const payload = connector ? connectorPayload(c, tools, config) : choicePayload(c, tools, config);
      const answer = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
        headers: { 'Content-Type': 'application/json', 'x-api-key': config.key, 'anthropic-version': '2023-06-01',
          ...(connector ? { 'anthropic-beta': 'mcp-client-2025-11-20' } : {}) }, body: JSON.stringify(payload) });
      if (!answer.ok) throw new Error(`Claude request failed (HTTP ${answer.status}); response omitted.`);
      // Client tool calls are only scored, never executed. Connector tools are allowlisted read-only.
      results.push(score(c, callsFrom(await answer.json(), connector ? 'connector' : 'choice'), tools));
    }
    const dir = new URL('../evals/runs/', import.meta.url);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL(`${Date.now()}-${mode.slice(2)}.json`, dir), JSON.stringify({ mode, model: config.model, results }, null, 2) + '\n');
    console.log(`${results.filter(r => r.pass).length}/${results.length} passed. Widget scores check metadata; rendering requires manual client tests.`);
    if (results.some(r => !r.pass)) process.exitCode = 1;
  }
} catch (error) {
  // Never dump response bodies, headers, input arguments or credentials.
  console.error(error instanceof Error && !['TypeError', 'SyntaxError', 'ZodError'].includes(error.name) ? error.message : 'Eval setup or response validation failed; sensitive details omitted.');
  process.exitCode = 1;
}
