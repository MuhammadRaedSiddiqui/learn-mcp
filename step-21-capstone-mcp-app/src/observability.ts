import { AsyncLocalStorage } from 'node:async_hooks';
import { env, tracing } from 'cloudflare:workers';
import { toolScopes } from './permissions';
import type { TenantContext } from './tenant';

type Context = { requestId:string; operation:string; company?:string; caller?:string };
const active = new AsyncLocalStorage<Context>();
const methods = new Set(['tools/list','prompts/list','prompts/get','resources/list',
  'resources/templates/list','resources/read','server/discover','ping']);

export function identifyOperation(method:string, name:unknown) {
  const current=active.getStore();
  if (!current) return;
  current.operation=method==='tools/call' && typeof name==='string' && Object.hasOwn(toolScopes,name)
    ? name : methods.has(method) ? method : 'unknown';
}

export async function identifyCaller(actor:TenantContext) {
  const current=active.getStore();
  if (!current) return;
  actor.requestId=current.requestId;
  const bytes=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',bytes.encode(env.REQUEST_STATE_HMAC_KEY),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const tag=async (ids:string[])=>{
    const mac=await crypto.subtle.sign('HMAC',key,bytes.encode(JSON.stringify(['inventory-log',...ids])));
    return Array.from(new Uint8Array(mac).slice(0,12),n=>n.toString(16).padStart(2,'0')).join('');
  };
  current.company=await tag([actor.orgId]);
  current.caller=await tag([actor.orgId,actor.userId]);
}

async function outcome(response:Response, operation:string) {
  if (response.status===429) return 'limited';
  if ([401,403].includes(response.status)) return 'denied';
  if (!response.ok) return 'error';
  if (Object.hasOwn(toolScopes,operation) && response.headers.get('content-type')?.includes('application/json')) {
    const body=await response.clone().json<{error?:unknown;result?:{resultType?:string;isError?:boolean;content?:{text?:string}[]}}>().catch(()=>null);
    if (body?.result?.resultType==='input_required') return 'confirmation';
    if (body?.result?.content?.[0]?.text?.startsWith('{"message":') &&
        body.result.content[0].text.includes('"confirmationRequired":true')) return 'confirmation';
    if (!body || body.error || body.result?.isError) return 'error';
  }
  return 'ok';
}

export function observe(run:()=>Promise<Response>) {
  const context:Context={requestId:crypto.randomUUID(),operation:'mcp'};
  return active.run(context,()=>tracing.enterSpan('inventory.mcp',async span=>{
    const start=performance.now();
    let response:Response;
    try {response=await run();}
    catch {response=new Response('Inventory unavailable. Please retry.',{status:500});}
    const result=await outcome(response,context.operation);
    const durationMs=Math.round(performance.now()-start);
    span.setAttributes({'request.id':context.requestId,'mcp.operation':context.operation,
      'company.tag':context.company,'caller.tag':context.caller,'mcp.outcome':result,'http.response.status_code':response.status});
    span.setStatus({code:result==='error'?'error':'ok'});
    const traceId=span.spanContext().traceId;
    console.log(JSON.stringify({event:'inventory.request',...context,status:response.status,result,durationMs,
      traceId:/^[a-f0-9]{32}$/.test(traceId)&&!/^0+$/.test(traceId)?traceId:null}));
    const headers=new Headers(response.headers);
    headers.set('X-Request-Id',context.requestId);
    headers.set('Cache-Control','no-store');
    return new Response(response.body,{headers,status:response.status});
  }));
}
