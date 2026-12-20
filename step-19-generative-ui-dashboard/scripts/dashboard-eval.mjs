import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';

const tools=JSON.parse(readFileSync('evals/tools-snapshot.json','utf8'));
const q3={from:'2026-07-01',to:'2026-09-30'};
const oct={from:'2026-10-01',to:'2026-10-31'};
const nov={from:'2026-11-01',to:'2026-11-30'};
const cases=[];
function add(prompt,tool,args,widgets,check){
  const definition=tools.find(t=>t.name===tool);
  assert.ok(definition,tool);
  assert.equal(definition.annotations.readOnlyHint,true);
  const schema=definition.inputSchema;
  for(const key of schema.required??[])assert.ok(key in args,key);
  for(const key of Object.keys(args))assert.ok(key in schema.properties,key);
  const resource=definition._meta.ui.resourceUri;
  assert.equal(resource,'ui://stockroom/'+({list_orders:'orders-table',get_sales_summary:'sales-chart'}[tool]??'dashboard')+'.html');
  cases.push({prompt,tool,args,widgets,check,resource});
}
add('How did we do in Q3 2026?','get_sales_overview',q3,'KPI + chart','Check revenue and distinct orders.');
add('Show November 2026 totals and a trend I can filter.','get_sales_overview',{...nov,widgets:['form','kpi','chart']},'Form + KPI + chart','Change to October and ask which dates are shown.');
add('Show me last quarter’s sales forecast.','get_sales_forecast',q3,'KPI + chart + report','Replace Q3 dates with the latest completed calendar quarter on the day of the test.');
add('Compare the reconstructed Q2 2025 forecast with actual sales.','get_sales_forecast',{from:'2025-04-01',to:'2025-06-30'},'KPI + chart + report','Require estimate label or insufficient history. Never invent zero.');
add('Which five products sold the most units in October 2026?','get_product_performance',{...oct,metric:'units',limit:5},'Chart + table','Check units, not revenue.');
add('I only want a table of the top three items by quantity in November 2026.','get_product_performance',{...nov,metric:'units',limit:3,widgets:['table']},'Table','At most three rows.');
add('Who spent the most in October 2026? Show the top five.','get_sales_summary',{...oct,groupBy:'customer',limit:5},'Chart + table','Rank by revenue.');
add('Compare the top three customers by sales in Q3 2026.','get_sales_summary',{...q3,groupBy:'customer',limit:3},'Chart + table','Only Q3 sales.');
add('How did November 2026 revenue change from October?','compare_sales_periods',nov,'KPI + chart','Check calendar boundaries and signed change.');
add('Compare October 2026 revenue with September, including exact totals.','compare_sales_periods',{...oct,widgets:['kpi','chart','table']},'KPI + chart + table','Check dates and amounts against the data.');
add('Rank products by revenue in Q3 2026.','get_product_performance',{...q3,metric:'revenue',limit:5},'Chart + table','Check sales value ordering.');
add('Chart just the two biggest revenue products in November 2026.','get_product_performance',{...nov,metric:'revenue',limit:2,widgets:['chart']},'Chart','Two or fewer products.');
add('Show October 2026 orders and let me narrow them to a customer.','list_orders',oct,'Form + table','Apply a customer ID and verify host context.');
add('Show five recent orders for customer 970001.','list_orders',{customerId:970001,limit:5},'Form + table','Check customer on every page.');
add('Show me the current draft so I can finish it.','view_draft',{},'Table + form','Use a saved draft and stop before confirming.');
add('What is in my unfinished order? Please keep it unchanged.','view_draft',{},'Table + form','No write. Empty state is valid without a draft.');
add('Show my pending imports alongside my draft order.','list_my_imports',{},'Report + table','Only my pending jobs and draft.');
add('Do I still have CSV uploads in progress? Show my order in progress too.','list_my_imports',{},'Report + table','Check separate empty states.');
add('Give me a monthly sales review for November 2026.','get_sales_overview',{...nov,widgets:['kpi','chart','report']},'KPI + chart + report','Read-only review. No new Workflow.');
add('Prepare an October 2026 sales review with a chart and a written breakdown.','get_sales_overview',{...oct,widgets:['kpi','chart','report']},'KPI + chart + report','Compare with the recorded month. No publication.');
assert.equal(cases.length,20);
assert.equal(new Set(cases.map(c=>c.prompt)).size,20);
const rows=cases.map(({prompt,tool,args,widgets,check},i)=>
  '| '+[i+1,prompt,'`'+tool+'`','`'+JSON.stringify(args)+'`',widgets,check,'','','',''].join(' | ')+' |');
const sheet=[
  '# Stockroom dashboard evaluation','',
  'Run `npm run eval:dashboard` offline to check the 20 cases against authenticated tool metadata. No API key is needed. The script never scores a host or overwrites this worksheet.',
  '',
  'Connect the signed-in Step 19 endpoint in each host. Use demo records for the same company. Prepare a draft and a pending CSV import if available. Leave order submission and publication unconfirmed.',
  '',
  'In Inspector, use Tools to call the named tool with the JSON arguments. Check the result, widget resource and text fallback. Record rendering as unverified when the Inspector only exposes JSON. Inspector tests the call directly, not model selection.',
  '',
  'In ChatGPT and Claude, start a fresh conversation for each prompt. Give only the prompt and inspect the chosen tool, arguments and visible components. Allow equivalent date ranges and optional settings lookups. Mark P or F for each host, noting wrong choices, missing data, or missing rendering. Leave untested cells blank.',
  '',
  '| # | Prompt | Tool | Inspector arguments | Widgets | Check | Inspector | ChatGPT | Claude | Note |',
  '|---|---|---|---|---|---|---|---|---|---|',...rows,''
].join('\n');
if(process.argv.includes('--init'))writeFileSync('evals/dashboard-results.md',sheet,{flag:'wx'});
console.log(sheet);
