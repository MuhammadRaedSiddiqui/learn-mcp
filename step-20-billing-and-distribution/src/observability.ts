import { AsyncLocalStorage } from 'node:async_hooks';
import { tracing } from 'cloudflare:workers';
import { toolScopes } from './permissions';

type Correlation = { requestId?: string; userId?: string; orgId?: string };
const errorTypes = ['Error','TypeError','RangeError','SyntaxError','ZodError','SalesInputError','ReportInputError',
  'ImportInputError','AuthorityRefused','ReportRefused','ReportCancelled','TaskNotFound','DatabaseError',
  'AuthenticationError','PermissionError','ValidationError','RateLimitError','PayloadTooLarge','ProtocolError','ToolError'] as const;
export type ErrorType = typeof errorTypes[number];
export type ConfirmationReason = 'missing_state'|'missing_answer'|'wrong_response_key'|'wrong_action'|
  'invalid_answer_shape'|'word_mismatch'|'expired'|'quote_changed'|'nonce_reused'|'token_invalid'|
  'mixed_mechanisms'|'verification_failed';
type ConfirmationFacts = {
  hasRequestState:boolean; hasInputResponses:boolean; responseKeys:('confirm'|'other')[];
  responseKeyCount:number; action:'accept'|'decline'|'cancel'|'other';
  answerExtraKeyCount:number; contentExtraKeyCount:number; confirmationType:'string'|'number'|'object'|'other';
  typedLength:number; matchesRun:boolean; reason:ConfirmationReason|null;
};
type Observation = { requestId: string; userId?: string; orgId?: string; errorType?: ErrorType; confirmation?:ConfirmationFacts };
const observations = new AsyncLocalStorage<Observation>();
export function matchesRun(value:unknown):boolean {
  return typeof value==='string' && /^[Rr][Uu][Nn]$/.test(value.trim());
}
function record(value:unknown):Record<string,unknown> {
  return value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
// Project before SDK filtering. Never retain client strings, arbitrary keys or response objects.
export function noteConfirmation(state:unknown, responses:unknown, fallbackText:unknown) {
  const observation=observations.getStore();
  if (!observation || observation.confirmation) return;
  const entries=record(responses), keys=Object.keys(entries), answer=record(entries.confirm);
  const action=answer.action, content=record(answer.content);
  const text=responses===undefined ? fallbackText : content.confirmation;
  const responseKeys:ConfirmationFacts['responseKeys']=[];
  if (keys.includes('confirm')) responseKeys.push('confirm');
  if (keys.length>responseKeys.length) responseKeys.push('other');
  observation.confirmation={
    hasRequestState:state!==undefined,hasInputResponses:responses!==undefined,
    responseKeys,responseKeyCount:keys.length,
    answerExtraKeyCount:Object.keys(answer).filter(key=>key!=='action' && key!=='content').length,
    contentExtraKeyCount:Object.keys(content).filter(key=>key!=='confirmation').length,
    confirmationType:typeof text==='string'?'string':typeof text==='number'?'number':
      text!==null && typeof text==='object'?'object':'other',
    action:action==='accept'||action==='cancel'||action==='decline'?action:'other',
    typedLength:typeof text==='string'?text.length:0,matchesRun:matchesRun(text),reason:null
  };
}
export function noteRefusal(reason:ConfirmationReason) {
  const facts=observations.getStore()?.confirmation;
  if (facts) facts.reason ??= reason;
}
export function errorType(error: unknown): ErrorType {
  // Never serialize an exception, its message, stack, cause, code or arbitrary name.
  try {
    if (error instanceof Error) {
      const name = error.constructor.name;
      if ((errorTypes as readonly string[]).includes(name)) return name as ErrorType;
    }
  } catch { /* Hostile thrown values cannot influence telemetry. */ }
  return 'Error';
}
export function noteError(error: unknown): void { const state=observations.getStore(); if(state)state.errorType=errorType(error); }
export function identifyTool(userId: string, orgId: string): string | undefined {
  const state=observations.getStore();
  if(state){state.userId=userId;state.orgId=orgId;return state.requestId;}
}
const identity = (value: unknown) => typeof value==='string' && /^[A-Za-z0-9:_-]{1,200}$/.test(value) ? value : null;
const requestIdentity = (value: unknown) => typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value) ? value : crypto.randomUUID();
function traceId(): string | null {
  const id=tracing.getActiveSpan()?.spanContext().traceId;
  return id && /^[a-f0-9]{32}$/.test(id) && !/^0+$/.test(id) ? id : null;
}
function fields(context?: Correlation) {
  const ctx=context??observations.getStore();
  return {requestId:requestIdentity(ctx?.requestId),traceId:traceId(),userId:identity(ctx?.userId),companyId:identity(ctx?.orgId)};
}
function emit(entry: Record<string,unknown>): void { console.log(JSON.stringify(entry)); }
export function diagnostic(operation: 'auth'|'protocol'|'database.connection'|'database.cleanup'|'settings.cache'|'queue.invalid'|'queue.failure'|'outbox.retry'|'draft.expiry', type: ErrorType|null, ctx?: Correlation): void {
  emit({event:'diagnostic',operation,...fields(ctx),durationMs:0,result:type?'error':'ok',errorType:type});
}
type OperationName = 'db.transaction'|'queue.send'|'queue.consume'|'event.dispatch'|'workflow.create'|'workflow.get'|'workflow.status'|'workflow.signal'|'workflow.terminate'|'workflow.step';
export async function observeOperation<T>(operation: OperationName, context: Correlation, action: () => Promise<T>): Promise<T> {
  const started=performance.now(), correlation=fields(context);
  // Catch inside the span callback: enterSpan must never auto-record a raw error.
  const outcome = await tracing.enterSpan(operation,async span => {
    span.setAttributes({'request.id':correlation.requestId,'user.id':correlation.userId??undefined,'company.id':correlation.companyId??undefined});
    try { const value=await action();span.setStatus({code:'ok'});return {ok:true as const,value}; }
    catch(error){noteError(error);span.setAttribute('error.type',errorType(error));span.setStatus({code:'error'});span.recordException({name:errorType(error)});return {ok:false as const,error};}
  });
  emit({event:'operation',operation,...correlation,durationMs:Math.max(0,performance.now()-started),result:outcome.ok?'ok':'error',errorType:outcome.ok?null:errorType(outcome.error)});
  if(!outcome.ok)throw outcome.error;
  return outcome.value;
}
async function responseError(response: Response, hint?: ErrorType): Promise<ErrorType|null> {
  if(response.status===401)return 'AuthenticationError';
  if(response.status===403)return 'PermissionError';
  if(response.status===429)return 'RateLimitError';
  if(response.status===413)return 'PayloadTooLarge';
  if(!response.ok)return hint??'ProtocolError';
  try {
    const copy=response.clone();
    // tools/call responses are finite, including legacy SSE. Never inspect event streams here.
    const text=await copy.text();
    const bodies=copy.headers.get('Content-Type')?.includes('text/event-stream')
      ? text.split(/\r?\n\r?\n/).map(event=>event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n')).filter(Boolean).filter(data=>data!=='[DONE]').map(data=>JSON.parse(data))
      : [JSON.parse(text)];
    for(const body of bodies){
      if(body.error)return body.error.code===-32602?'ValidationError':hint??'ProtocolError';
      if(body.result?.isError)return hint??'ToolError';
    }
    return null;
  }catch{return hint??'ProtocolError';}
}
export async function observeTool(name: unknown, action: () => Promise<Response>, started=performance.now()): Promise<Response> {
  // Names are from the public registry, never an arbitrary caller-supplied string.
  const tool=typeof name==='string'&&Object.hasOwn(toolScopes,name)?name:'unknown';
  const state:Observation={requestId:crypto.randomUUID()};
  return observations.run(state,()=>tracing.enterSpan('tool.call',async span=>{
    span.setAttributes({'tool.name':tool,'request.id':state.requestId});
    let response:Response, failure:ErrorType|null;
    try{response=await action();failure=await responseError(response,state.errorType);}
    catch(error){failure=errorType(error);response=new Response('Internal server error',{status:500,headers:{'Cache-Control':'no-store'}});}
    span.setAttributes({'user.id':state.userId,'company.id':state.orgId,'tool.result':failure?'error':'ok'});
    if(failure){span.setAttribute('error.type',failure);span.setStatus({code:'error'});span.recordException({name:failure});}else span.setStatus({code:'ok'});
    const correlation=fields(state);
    emit({event:'tool_call',tool,...correlation,durationMs:Math.max(0,performance.now()-started),result:failure?'error':'ok',errorType:failure,
      ...(state.confirmation && {confirmation:state.confirmation})});
    const headers=new Headers(response.headers);headers.set('X-Request-Id',state.requestId);
    if(correlation.traceId)headers.set('X-Trace-Id',correlation.traceId);
    headers.set('Access-Control-Expose-Headers','WWW-Authenticate, X-Request-Id, X-Trace-Id');
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }));
}
