import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { CallToolResultSchema } from '@modelcontextprotocol/core';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker';
import { Client } from 'pg';
import { approvedRequest, request, setupAuthFor, token } from './fixtures';
import { forTenant } from '../src/postgres';
import { resolveTenant } from '../src/tenant';

const shared = 'tenancy-shared', enterprise = 'tenancy-enterprise';
const notFound = 'Order not found. Use an order ID from your current company.';
type OutputSchema = Parameters<CfWorkerJsonSchemaValidator['getValidator']>[0];
type Tool = {name:string;outputSchema:OutputSchema};

beforeEach(async () => {
  await setupAuthFor([shared,enterprise]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind(enterprise).run();
});
afterEach(() => vi.restoreAllMocks());

async function listed(name:string, org=shared) {
  const response=await request('tools/list',{},await token('user-a',org));
  expect(response.status).toBe(200);
  const body=await response.json<{result:{tools:Tool[]}}>();
  const tool=body.result.tools.find(t=>t.name===name);
  expect(tool).toBeDefined();
  return tool!;
}
async function call(name:string,args:Record<string,unknown>,org=shared) {
  const response=await approvedRequest('tools/call',{name,arguments:args},await token('user-a',org));
  expect(response.status).toBe(200);
  const body=await response.json<{result?:CallToolResult;error?:unknown}>();
  expect(body.error).toBeUndefined();
  expect(CallToolResultSchema.safeParse(body.result).success).toBe(true);
  // Compare the raw wire result, preserving every field (including SDK fields).
  return body.result!;
}
function validateResult(tool:Tool,result:CallToolResult) {
  // Some strict clients validate ANY structured content against the advertised
  // schema, even on errors. Exercise that rule as well as the MCP envelope.
  expect(CallToolResultSchema.safeParse(result).success).toBe(true);
  if (result.structuredContent !== undefined) {
    const check=new CfWorkerJsonSchemaValidator().getValidator(tool.outputSchema)(result.structuredContent);
    expect(check.valid,check.errorMessage).toBe(true);
  } else expect(result.isError).toBe(true);
}
function textError(tool:Tool,result:CallToolResult,text?:string) {
  validateResult(tool,result);
  expect(result.isError).toBe(true);
  expect(result).not.toHaveProperty('structuredContent');
  expect(result.content).toHaveLength(1);
  expect(result.content[0]).toMatchObject({type:'text'});
  if(text)expect(result.content).toEqual([{type:'text',text}]);
}

it.each([
  [shared,enterprise,701,801], [enterprise,shared,801,701],
] as const)('returns identical schema-compatible missing/foreign order errors in %s',async(org,other,ownId,foreignId)=>{
  const tool=await listed('get_order',org);
  const own=await call('get_order',{orderId:ownId},org);
  const foreignExists=await call('get_order',{orderId:foreignId},other);
  validateResult(tool,own);validateResult(tool,foreignExists);
  expect(own.structuredContent).toMatchObject({orderId:ownId});
  expect(foreignExists.structuredContent).toMatchObject({orderId:foreignId});
  const absent=await call('get_order',{orderId:2_147_483_647},org);
  const foreign=await call('get_order',{orderId:foreignId},org);
  textError(tool,absent,notFound);textError(tool,foreign,notFound);
  expect(foreign).toEqual(absent);
  for(const response of [absent,foreign]) {
    // Only these two SDK fields are excluded from the expected error shape.
    const {_meta,resultType,...error}=response;
    expect(error).toEqual({isError:true,content:[{type:'text',text:notFound}]});
    // They must contain only static server identity, never order/company data.
    expect(resultType).toBe('complete');
    expect(_meta).toEqual({
      'io.modelcontextprotocol/serverInfo':{name:'learn-mcp-step-19',version:'0.1.0'},
    });
  }

  // The old error object is invalid; the successful schema is still strict.
  const check=new CfWorkerJsonSchemaValidator().getValidator(tool.outputSchema);
  expect(check({error:notFound}).valid).toBe(false);
  expect(check({...own.structuredContent as object,unexpected:true}).valid).toBe(false);
  expect(check({...own.structuredContent as object,orderId:0}).valid).toBe(false);
  for(const key of ['orderedOn','orderId','customerId','customer']) {
    const partial={...own.structuredContent as Record<string,unknown>};delete partial[key];
    expect(check(partial).valid,`${key} must remain required`).toBe(false);
  }
});

it.each([
  ['describe_schema',{}], ['answer_business_question',{question:'monthly_revenue'}],
  ['compare_designs',{question:'monthly_revenue'}], ['list_orders',{}],
  ['get_sales_summary',{}], ['get_order',{orderId:701}], ['open_order_form',{}],
  ['create_order',{customerId:701,orderedOn:'2026-12-13',items:[{productId:701,quantity:1}]}],
] as const)('keeps %s database errors text-only under its unchanged output schema',async(name,args)=>{
  const tool=await listed(name);
  vi.spyOn(Client.prototype,'connect').mockRejectedValue(new Error('Disposable test connection failure.'));
  textError(tool,await call(name,args));
});

it.each(['get_import_status','get_report_status','approve_report'] as const)('keeps %s missing/foreign record errors identical and text-only',async name=>{
  const foreignId=crypto.randomUUID(),absentId=crypto.randomUUID();
  const ctx=(await resolveTenant(env.AUTH_DB,'user-a',enterprise))!;
  await forTenant(ctx,async(db,org)=>{
    if(name==='get_import_status')await db.query('INSERT INTO sales.imports(org_id,import_id,user_id,total_rows) VALUES($1,$2,$3,1)',[org,foreignId,'user-a']);
    else await db.query("INSERT INTO sales.report_runs(org_id,run_id,user_id,year,status) VALUES($1,$2,$3,2026,'waiting')",[org,foreignId,'user-a']);
  },'write');
  const tool=await listed(name),key=name==='get_import_status'?'importId':'runId';
  const missing=await call(name,{[key]:absentId});
  const foreign=await call(name,{[key]:foreignId});
  const message=name==='get_import_status'?'Import not found for the signed-in user.':'Report not found.';
  textError(tool,missing,message);textError(tool,foreign,message);
  expect(foreign).toEqual(missing);
});

it('keeps remove_member missing/foreign membership errors identical and text-only',async()=>{
  await env.AUTH_DB.prepare('INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,0,0)')
    .bind('foreign-only','Foreign fixture','foreign-only@example.test').run();
  await env.AUTH_DB.prepare('INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES(?,?,?,?,0)')
    .bind('foreign-membership',enterprise,'foreign-only','member').run();
  const tool=await listed('remove_member');
  const missing=await call('remove_member',{email:'absent@example.test'});
  const foreign=await call('remove_member',{email:'foreign-only@example.test'});
  textError(tool,missing,'Member not found in your company.');
  textError(tool,foreign,'Member not found in your company.');
  expect(foreign).toEqual(missing);
});
