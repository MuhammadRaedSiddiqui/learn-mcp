import { DurableObject,env } from 'cloudflare:workers';
import { resolveTenant,tenantKey,type TenantContext } from './tenant';
import { cursorFor,eventView,headPosition,lookupEvent,readEvents } from './event-store';
import { envelope,queuedEvent,occurrence,type QueuedEvent,type Occurrence } from './event-schema';
import { CallbackError,postWebhook,verifyCallback,signedHeaders,equalText } from './event-webhook';
import { pendingOutbox, markOutbox } from './outbox-service';
import { observeOperation, diagnostic } from './observability';

export type Subscription={id:string;orgId:string;userId:string;name:Occurrence['name'];url:string;secret:string;expires:number;position:string};
type TestReceiver={secret:string;expires:number;events:Occurrence[];seen:string[]};
export function companyEvents(orgId:string) {return env.COMPANY_EVENTS.getByName(tenantKey({orgId},'events'));}
export async function subscriptionId(ctx:Pick<TenantContext,'orgId'|'userId'>,name:string,url:string) {
  // arguments is currently the validated empty object. Include it in the canonical key.
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([ctx.orgId,ctx.userId,url,name,{}])));
  return 'sub_'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
export class CompanyEvents extends DurableObject<Env> {
  // Only an execution lock is in memory; subscriptions, positions and acknowledgements are durable.
  private serial:Promise<unknown>=Promise.resolve();
  private async bind(orgId:string) {
    const known=await this.ctx.storage.get<string>('org');
    if(known&&known!==orgId)return false;
    if(!known)await this.ctx.storage.put('org',orgId);
    return true;
  }
  async testReceiver(orgId:string,userId:string,action:'start'|'status'|'stop') {
    if(!await this.bind(orgId)||!await resolveTenant(this.env.AUTH_DB,userId,orgId))return null;
    const key='test:'+userId;
    if(action==='stop'){await this.ctx.storage.delete(key);return null;}
    let receiver=await this.ctx.storage.get<TestReceiver>(key);
    if(action==='start'&&(!receiver||receiver.expires<Date.now())) {
      receiver={secret:'whsec_'+btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),expires:Date.now()+3600000,events:[],seen:[]};
      await this.ctx.storage.put(key,receiver);
    }
    return receiver??null;
  }
  // Public callback route calls this RPC; only a recent valid Standard Webhooks signature can write.
  async receiveTest(orgId:string,userId:string,body:string,headers:Record<string,string>) {
    if(await this.ctx.storage.get('org')!==orgId)return {status:401,body:{error:'Invalid subscriber.'}};
    const receiver=await this.ctx.storage.get<TestReceiver>('test:'+userId);
    if(!receiver||receiver.expires<Date.now()||body.length>16384)return {status:401,body:{error:'Invalid subscriber.'}};
    if(!await resolveTenant(this.env.AUTH_DB,userId,orgId))return {status:401,body:{error:'Subscriber access revoked.'}};
    const stamp=headers['webhook-timestamp'],id=headers['webhook-id'],sub=headers['x-mcp-subscription-id'];
    if(!id||!sub||!/^\d+$/.test(stamp??'')||Math.abs(Date.now()/1000-Number(stamp))>300)return {status:401,body:{error:'Invalid signature.'}};
    const expected=await signedHeaders(receiver.secret,id,sub,body,stamp);
    if(!equalText(headers['webhook-signature']??'',expected['webhook-signature']))return {status:401,body:{error:'Invalid signature.'}};
    try {
      const parsed=JSON.parse(body);
      if(parsed.type==='verification'&&typeof parsed.challenge==='string')return {status:200,body:{challenge:parsed.challenge}};
      const event=occurrence.parse(parsed),key=sub+':'+event.eventId;
      await this.ctx.storage.transaction(async storage=>{
        const current=await storage.get<TestReceiver>('test:'+userId);
        if(!current||current.secret!==receiver.secret)return;
        if(!current.seen.includes(key)) {
          current.seen.push(key);current.events.push(event);
          current.seen=current.seen.slice(-100);current.events=current.events.slice(-100);
          await storage.put('test:'+userId,current);
        }
      });
      return {status:200,body:{accepted:true,eventId:event.eventId}};
    }catch{return {status:400,body:{error:'Invalid event.'}};}
  }
  async subscribe(raw:Subscription) {
    if(!await this.bind(raw.orgId))return {ok:false as const,reason:'challenge_failed'};
    const current=await resolveTenant(this.env.AUTH_DB,raw.userId,raw.orgId);
    if(!current)throw new Error('Subscription forbidden.');
    const old=await this.ctx.storage.get<Subscription>('sub:'+raw.id);
    if(!old&&(await this.ctx.storage.list({prefix:'sub:',limit:21})).size>=20)throw new Error('Subscription limit reached.');
    try {await verifyCallback(raw.url,raw.secret,raw.id,async()=>{
      const live=await resolveTenant(this.env.AUTH_DB,raw.userId,raw.orgId);return !!live&&live.binding===current.binding;
    });}
    catch(error) {return {ok:false as const,reason:error instanceof CallbackError?error.reason:'connection_refused'};}
    const stillCurrent=await resolveTenant(this.env.AUTH_DB,raw.userId,raw.orgId);
    if(!stillCurrent||stillCurrent.binding!==current.binding)throw new Error('Subscription authority revoked.');
    const sub={...raw,position:old&&old.expires>Date.now()&&BigInt(old.position)>BigInt(raw.position)?old.position:raw.position};
    await this.ctx.storage.put('sub:'+sub.id,sub);
    await this.ctx.storage.setAlarm(Date.now()+1000);
    return {ok:true as const,id:sub.id,refreshBefore:new Date(sub.expires).toISOString(),cursor:await cursorFor(sub.orgId,sub.name,sub.position),truncated:false};
  }
  async unsubscribe(orgId:string,userId:string,id:string) {
    if(!await this.bind(orgId))return false;
    const sub=await this.ctx.storage.get<Subscription>('sub:'+id);
    if(!sub||sub.userId!==userId||sub.orgId!==orgId)return false;
    return this.ctx.storage.delete('sub:'+id);
  }
  async dispatch(raw:QueuedEvent) {
    const msg=queuedEvent.parse(raw);
    if(!await this.bind(msg.orgId))return {rejected:true};
    const current=await resolveTenant(this.env.AUTH_DB,msg.userId,msg.orgId);
    if(!current)return; // Revoked producer cannot initiate background sends.
    current.requestId=msg.requestId;
    const row=await lookupEvent(current,msg); // Never trust a queue-carried payload.
    // A real queue receipt also closes the send/mark race when the cron failed after enqueue.
    if(!await resolveTenant(this.env.AUTH_DB,msg.userId,msg.orgId))return;
    await markOutbox(current,msg.eventId);
    const run=this.serial.then(()=>observeOperation('event.dispatch',current,async()=>{
      await this.drain();
      if(row.name==='sales.threshold_reached')await this.ctx.storage.put('last-threshold:'+('month' in row.data?row.data.month:''),row.event_id);
    }));
    this.serial=run.catch(()=>{});
    await run;
  }
  async alarm() {
    const run=this.serial.then(()=>this.drain());this.serial=run.catch(()=>{});await run;
  }
  private async drain() {
    let retry=false, nextExpiry=Infinity;
    const org=await this.ctx.storage.get<string>('org');
    if(!org)return;
    for(const [key,sub] of await this.ctx.storage.list<Subscription>({prefix:'sub:'})) {
      if(sub.orgId!==org)throw new Error('Subscription tenant mismatch.');
      const current=await resolveTenant(this.env.AUTH_DB,sub.userId,org);
      if(sub.expires<=Date.now()||!current) {await this.ctx.storage.delete(key);continue;}
      nextExpiry=Math.min(nextExpiry,sub.expires);
      // Small pages bound each activation. Persist the watermark only after accepted delivery.
      const page=await readEvents(current,sub.name,sub.position,5);
      for(const row of page.rows) {
        if(row.refused_reason) {sub.position=row.position;await this.ctx.storage.put(key,sub);continue;}
        // Never let a replay/retry alarm bypass the outbox-to-Queue handoff, or skip a pending earlier event.
        if(!row.published_at){retry=true;break;}
        const producer=await resolveTenant(this.env.AUTH_DB,row.user_id,org);
        if(!producer) {sub.position=row.position;await this.ctx.storage.put(key,sub);continue;}
        if(!await resolveTenant(this.env.AUTH_DB,sub.userId,org)) {await this.ctx.storage.delete(key);break;}
        const receipt=`sent:${sub.id}:${row.event_id}`;
        if(!await this.ctx.storage.get(receipt)) {
          const body={...eventView(row),cursor:await cursorFor(org,sub.name,sub.position)};
          try {
            const response=await postWebhook(sub.url,sub.secret,row.event_id,sub.id,body,async()=>{
              const producerNow=await resolveTenant(this.env.AUTH_DB,row.user_id,org);
              const subscriberNow=await resolveTenant(this.env.AUTH_DB,sub.userId,org);
              return !!producerNow&&!!subscriberNow&&producerNow.binding===current.binding&&subscriberNow.binding===current.binding&&sub.expires>Date.now();
            });
            if(!response.ok&&response.status!==410&&response.status!==413)throw new Error('Webhook retry.');
            // 410/413 abandon this occurrence, not the subscription.
            await this.ctx.storage.put(receipt,true);
            await this.ctx.storage.delete(`retry:${sub.id}:${row.event_id}`);
          } catch {
            const attemptKey=`retry:${sub.id}:${row.event_id}`;
            const attempts=(await this.ctx.storage.get<number>(attemptKey)??0)+1;
            await this.ctx.storage.put(attemptKey,attempts);
            if(attempts<5) {retry=true;break;}
            // Bounded retries: preserve a failure record; replay remains available from Neon.
            await this.ctx.storage.put(`failed:${sub.id}:${row.event_id}`,{eventId:row.event_id,at:Date.now()});
          }
        }
        sub.position=row.position;
        const live=await this.ctx.storage.get<Subscription>(key);
        // Do not resurrect an unsubscribe or overwrite a concurrent refresh/secret rotation.
        if(live&&live.secret===sub.secret&&live.expires===sub.expires)await this.ctx.storage.put(key,sub);
      }
      retry ||= page.hasMore;
    }
    if(retry)await this.ctx.storage.setAlarm(Date.now()+30000);
    else if(Number.isFinite(nextExpiry))await this.ctx.storage.setAlarm(nextExpiry);
  }
}

// The cron runs as a scoped service identity, not an invented user token or a captured admin role.
export async function dispatchOutbox() {
  const {results}=await env.AUTH_DB.prepare('SELECT org_id,tier,database_binding AS binding FROM tenants').all<{org_id:string;tier:string;binding:string}>();
  for(const route of results) {
    let ctx:TenantContext;
    const service={orgId:route.org_id,userId:'service:event-outbox',requestId:crypto.randomUUID(),role:'member' as const};
    if(route.tier==='shared'&&route.binding==='HYPERDRIVE')ctx={...service,tier:'shared',binding:'HYPERDRIVE'};
    else if(route.tier==='enterprise'&&route.binding==='HYPERDRIVE_ENTERPRISE')ctx={...service,tier:'enterprise',binding:'HYPERDRIVE_ENTERPRISE'};
    else continue;
    try {await publishPending(ctx);}
    catch {diagnostic('outbox.retry','Error',ctx);}
  }
}
import { forTenant } from './postgres';
export async function publishPending(ctx:TenantContext) {
  // Concurrent scans may enqueue twice. Stable event IDs plus durable subscriber positions make that harmless.
  const pending=await pendingOutbox(ctx);
  for(const row of pending) {
    const producer=await resolveTenant(env.AUTH_DB,row.user_id,ctx.orgId);
    if(!producer||producer.binding!==ctx.binding) {await markOutbox(ctx,row.event_id,true);continue;}
    const msg={...envelope.parse({orgId:ctx.orgId,userId:row.user_id,requestId:row.request_id}),eventId:row.event_id};
    await observeOperation('queue.send',msg,()=>env.EVENTS.send(msg));
    await markOutbox({...ctx,requestId:row.request_id},row.event_id);
  }
}
export async function consumeEvents(batch:MessageBatch<unknown>) {
  if(!/^learn-mcp-step-19(?:-staging|-production)?-events$/.test(batch.queue))throw new Error('Unexpected event queue.');
  for(const message of batch.messages) {
    const parsed=queuedEvent.safeParse(message.body);
    if(!parsed.success) {message.ack();continue;}
    try {await observeOperation('queue.consume',parsed.data,()=>companyEvents(parsed.data.orgId).dispatch(parsed.data));message.ack();}
    catch {message.retry({delaySeconds:30});}
  }
}
