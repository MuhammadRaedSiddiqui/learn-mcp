import { expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { CallToolResultSchema } from '@modelcontextprotocol/core';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker';
import { approvedRequest, setupAuthFor, token } from './fixtures';

it('captures and validates the actual widget callback error without structured success data',async()=>{
  await setupAuthFor(['tenancy-shared','tenancy-enterprise']);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind('tenancy-enterprise').run();
  const bearer=await token('user-a','tenancy-shared');
  const response=await approvedRequest('tools/call',{name:'create_order',arguments:{
    customerId:801,orderedOn:'2026-12-09',items:[{productId:701,quantity:1}],
  }},bearer);
  const rpc=await response.json<{result:CallToolResult;error?:unknown}>();
  expect(response.status).toBe(200);expect(rpc.error).toBeUndefined();
  expect(CallToolResultSchema.safeParse(rpc.result).success).toBe(true);
  const listed=await (await approvedRequest('tools/list',{},bearer)).json<{result:{tools:{name:string;
    outputSchema:Parameters<CfWorkerJsonSchemaValidator['getValidator']>[0]}[]}}>();
  const schema=listed.result.tools.find(tool=>tool.name==='create_order')!.outputSchema;
  console.log('Actual create_order widget error result:\n'+JSON.stringify(rpc.result,null,2));
  console.log('structuredContent present: '+Object.hasOwn(rpc.result,'structuredContent'));
  console.log('Actual create_order outputSchema:\n'+JSON.stringify(schema,null,2));
  expect(rpc.result.isError).toBe(true);
  expect(rpc.result.content).toEqual([{type:'text',text:'Customer not found. Use a customer ID from your company.'}]);
  expect(rpc.result).not.toHaveProperty('structuredContent');
  // The success schema stays strict, rather than accepting a fabricated error row.
  expect(new CfWorkerJsonSchemaValidator().getValidator(schema)({error:'Customer not found.'}).valid).toBe(false);
});
