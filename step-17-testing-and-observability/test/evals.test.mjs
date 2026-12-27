import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateCases, callsFrom, score, choicePayload, connectorPayload, liveConfig, parseRpc, writeManualTables } from '../evals/lib.mjs';

const cases = JSON.parse(await readFile('evals/sales-prompts.json', 'utf8'));
const tools = JSON.parse(await readFile('evals/tools-snapshot.json', 'utf8'));
const config = { model: 'offline-test-model', url: 'https://staging.example.test/mcp', token: 'offline-placeholder' };
test('all 30 expectations validate against the 31 real schemas and all four widget bindings', () => {
  assert.equal(tools.length, 31);
  assert.equal(validateCases(cases, tools).length, 30);
});
test('offline validation rejects unknown tools, invalid arguments, widgets and write connector cases', () => {
  for (const change of [
    c => { c.expected.tool = 'invented_tool'; },
    c => { c.expected.arguments.limit = 'ten'; },
    c => { c.expected.arguments.limit = 26; },
    c => { c.expected.arguments.orgId = 'foreign'; },
    c => { c.expected.widget = 'none'; },
  ]) {
    const bad = structuredClone(cases); change(bad[0]);
    assert.throws(() => validateCases(bad, tools));
  }
  const bad = structuredClone(cases); bad.find(c => c.expected.tool === 'create_order').connector = true;
  assert.throws(() => validateCases(bad, tools), /read-only/);
});
test('parses structured tool calls only, ignoring prose and other servers', () => {
  // Synthetic parser fixture, not a recorded model evaluation.
  const content = [{type:'text',text:'Use create_order with {}'},
    {type:'tool_use',name:'list_orders',input:{limit:10}},
    {type:'mcp_tool_use',id:'order',server_name:'stockroom-staging',name:'get_order',input:{orderId:970001}},
    {type:'mcp_tool_use',server_name:'other',name:'create_order',input:{}},
    {type:'mcp_tool_result',tool_use_id:'order',is_error:false,content:[]}];
  assert.deepEqual(callsFrom({content},'choice'),[{name:'list_orders',input:{limit:10}}]);
  assert.deepEqual(callsFrom({content},'connector'),[{name:'get_order',input:{orderId:970001}}]);
  assert.deepEqual(callsFrom({content:[content[0]]},'choice'),[]);
});
function scoreConnector(...results) {
  const use = { type: 'mcp_tool_use', id: 'orders', server_name: 'stockroom-staging',
    name: 'list_orders', input: { limit: 10 } };
  return score(cases[0], callsFrom({ content: [use, ...results] }, 'connector'), tools);
}
const goodResult = { type: 'mcp_tool_result', tool_use_id: 'orders', is_error: false, content: [] };
test('connector fails a correct selection when the matching result is an error', () => {
  const result = scoreConnector({ ...goodResult, tool_use_id: 'other' }, { ...goodResult, is_error: true });
  assert.equal(result.toolCorrect, true);
  assert.equal(result.pass, false);
  assert.match(result.reason, /error/i);
});
test('connector fails a correct selection without a matching result', () => {
  for (const result of [scoreConnector(), scoreConnector({ ...goodResult, tool_use_id: 'other' })]) {
    assert.equal(result.toolCorrect, true);
    assert.equal(result.pass, false);
    assert.match(result.reason, /missing/i);
  }
});
test('connector passes a correct selection with a successful matching result', () => {
  const result = scoreConnector({ ...goodResult, tool_use_id: 'other', is_error: true }, goodResult);
  assert.equal(result.pass, true);
  assert.equal(result.reason, undefined);
});
test('scores tool, normalized arguments and widget metadata without executing tools', () => {
  assert.equal(score(cases[0],[{name:'list_orders',input:{limit:10}}],tools).pass,true);
  assert.equal(score(cases[0],[{name:'list_orders',input:{}}],tools).pass,true); // Real schema default is 10.
  for (const calls of [[],[{name:'list_orders',input:{limit:11}}],[{name:'get_order',input:{orderId:970001}}],
    [{name:'list_orders',input:{limit:10}},{name:'list_orders',input:{limit:10}}]]) {
    assert.equal(score(cases[0],calls,tools).pass,false);
  }
});
test('minimal expectations allow schema-valid optional arguments but still reject wrong or invalid inputs', () => {
  const c = cases.find(c => c.expected.tool === 'find_products');
  assert.deepEqual(Object.keys(c.expected.arguments),['question']);
  assert.equal(score(c,[{name:c.expected.tool,input:{...c.expected.arguments,limit:5}}],tools).pass,true);
  assert.equal(score(c,[{name:c.expected.tool,input:{...c.expected.arguments,limit:11}}],tools).pass,false);
  assert.equal(score(c,[{name:c.expected.tool,input:{...c.expected.arguments,orgId:'foreign'}}],tools).pass,false);
  assert.equal(score(c,[{name:c.expected.tool,input:{limit:3}}],tools).pass,false);
  const monthly = cases.find(c=>c.id==='sales-06');
  assert.equal(score(monthly,[{name:monthly.expected.tool,input:{...monthly.expected.arguments,limit:24}}],tools).pass,true);
  assert.equal(score(monthly,[{name:monthly.expected.tool,input:{...monthly.expected.arguments,from:'2025-01-01'}}],tools).pass,false);
});
test('keeps confusable cases and puts capability/state context in notes, outside the user prompt', () => {
  for (const name of ['get_report_status','start_sales_report','submit_draft']) {
    const bad = structuredClone(cases);
    for (const c of bad.filter(c=>c.expected.tool===name)) c.expected={tool:'describe_schema',arguments:{},widget:'none'};
    assert.throws(()=>validateCases(bad,tools),/confusable tool coverage/);
  }
  for (const id of ['sales-24','sales-26','sales-28']) {
    const c=cases.find(c=>c.id===id);
    assert.ok(c.note);
    const payload=choicePayload(c,tools,config);
    assert.equal(payload.system,c.note);
    assert.equal(payload.messages[0].content,c.prompt);
    assert.doesNotMatch(c.prompt,/MCP|widget|confirmation/);
    assert.ok(!c.note.includes(c.expected.tool));
  }
  const background=cases.find(c=>c.id==='sales-27');
  assert.equal(background.note,undefined);
  assert.equal(choicePayload(background,tools,config).system,undefined);
  assert.equal(background.expected.tool,'start_sales_report');
  assert.equal(background.expected.widget,'none');
  assert.match(background.prompt,/check back.*later/i);
  assert.doesNotMatch(background.prompt,/MCP|Tasks|capabilit/i);
});
test('API payload builders omit tool_choice and default-disable all connector writes', () => {
  const choice = choicePayload(cases[0],tools,config);
  assert.equal(choice.tools.length,31);
  assert.deepEqual(choice.tools[0].input_schema,tools[0].inputSchema);
  assert.equal('tool_choice' in choice,false);
  assert.equal('mcp_servers' in choice,false);
  const connector = connectorPayload(cases[0],tools,config);
  assert.equal('tool_choice' in connector,false);
  assert.deepEqual(connector.tools[0].default_config,{enabled:false});
  for (const name of Object.keys(connector.tools[0].configs)) assert.equal(tools.find(t=>t.name===name).annotations.readOnlyHint,true);
  assert.equal('create_order' in connector.tools[0].configs,false);
  assert.throws(()=>connectorPayload(cases.find(c=>c.expected.tool==='create_order'),tools,config));
  const changed = structuredClone(tools); changed.find(t=>t.name==='list_orders').annotations.readOnlyHint=false;
  assert.throws(()=>connectorPayload(cases[0],changed,config));
});
test('MCP JSON and SSE discovery parsing returns the matching structured result', () => {
  const rpc = {jsonrpc:'2.0',id:1,result:{tools}};
  assert.deepEqual(parseRpc(JSON.stringify(rpc),'application/json'),rpc);
  assert.deepEqual(parseRpc('event: message\r\ndata: '+JSON.stringify(rpc)+'\r\n\r\n','text/event-stream'),rpc);
  assert.throws(()=>parseRpc('data: {"method":"notification"}\n\n','text/event-stream'));
});
test('manual tables leave results empty and never overwrite learner results', async () => {
  await mkdir(resolve('.wrangler'),{recursive:true});
  const dir = await mkdtemp(resolve('.wrangler/eval-tables-'));
  try {
    await writeManualTables(dir,cases);
    for (const filename of ['chatgpt-results.md','inspector-results.md']) {
      const text = await readFile(join(dir,filename),'utf8');
      const rows = text.split('\n').filter(line=>line.startsWith('| sales-'));
      assert.equal(rows.length,30);
      assert.ok(rows.every(line=>line.endsWith(' |  |  |')));
      assert.match(text,/not possible for this learner, see NOTES.md/);
    }
    await writeFile(join(dir,'chatgpt-results.md'),'learner entered results');
    await writeManualTables(dir,cases);
    assert.equal(await readFile(join(dir,'chatgpt-results.md'),'utf8'),'learner entered results');
  } finally {
    assert.ok(dir.startsWith(resolve('.wrangler') + '\\') || dir.startsWith(resolve('.wrangler') + '/'));
    await rm(dir,{recursive:true,force:true});
  }
});
test('both live modes exit before network when environment credentials are missing', () => {
  assert.throws(()=>liveConfig({}),/ANTHROPIC_API_KEY, MCP_TOKEN, MCP_URL, ANTHROPIC_MODEL/);
  assert.throws(()=>liveConfig({ANTHROPIC_API_KEY:'placeholder',MCP_TOKEN:'placeholder',MCP_URL:'http://localhost/mcp',ANTHROPIC_MODEL:'placeholder'}),/HTTPS/);
  const env = {...process.env};
  const liveNames = ['ANTHROPIC_API_KEY','MCP_TOKEN','MCP_URL','ANTHROPIC_MODEL'];
  // Windows environment names are case-insensitive; strip every spelling.
  for (const name of Object.keys(env)) if (liveNames.includes(name.toUpperCase())) delete env[name];
  for (const mode of ['--choice','--connector']) {
    const result = spawnSync(process.execPath,['scripts/evals.mjs',mode],{env,encoding:'utf8'});
    assert.equal(result.status,1);
    assert.match(result.stderr,/Live eval not started. Missing environment variables: ANTHROPIC_API_KEY, MCP_TOKEN/);
  }
});
