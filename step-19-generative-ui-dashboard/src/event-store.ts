import type { Client } from 'pg';
import { env } from 'cloudflare:workers';
import { forTenant } from './postgres';
import { tenant, type TenantContext } from './tenant';
import { orderCreated, thresholdReached, type Occurrence, type QueuedEvent } from './event-schema';

export const DEFAULT_THRESHOLD_MINOR = 100000;
export type EventRow = {org_id:string;event_id:string;position:string;user_id:string;request_id:string;name:Occurrence['name'];data:Occurrence['data'];occurred_at:Date|string;published_at:Date|string|null;refused_reason?:string|null};
export function eventView(row:EventRow):Occurrence {
  return {eventId:row.event_id,name:row.name,timestamp:new Date(row.occurred_at).toISOString(),
    data:(row.name==='order.created'?orderCreated:thresholdReached).parse(row.data),_meta:{'learn-mcp/tenant':{orgId:row.org_id}}};
}

// Caller already holds saveOrder's company lock and transaction. A rollback removes both order and events.
export async function recordOrderEvents(db:Client,org:string,orderId:number,customerId:number,orderedOn:string) {
  const ctx=tenant();
  if(ctx.orgId!==org) throw new Error('Event tenant mismatch.');
  const {rows:[order]}=await db.query(`SELECT c.name AS customer_name, round(sum(i.quantity*i.unit_price)*100)::text AS total
    FROM sales.orders o JOIN sales.customers c USING(org_id,customer_id) JOIN sales.order_items i USING(org_id,order_id)
    WHERE o.org_id=$1 AND o.order_id=$2 GROUP BY c.name`,[org,orderId]);
  const data=orderCreated.parse({orderId,customerId,orderedOn,totalMinor:Number(order.total),
    customerName:String(order.customer_name).replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,80)});
  async function insert(id:string,name:string,payload:unknown) {
    await db.query('INSERT INTO sales.event_outbox(org_id,event_id,user_id,request_id,name,data) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
      [org,id,ctx.userId,ctx.requestId,name,JSON.stringify(payload)]);
  }
  await insert(crypto.randomUUID(),'order.created',data);
  const month=orderedOn.slice(0,7);
  const {rows:[sales]}=await db.query(`SELECT round(coalesce(sum(i.quantity*i.unit_price),0)*100)::text AS total
    FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
    WHERE o.org_id=$1 AND o.ordered_on>=($2||'-01')::date AND o.ordered_on<(($2||'-01')::date+interval '1 month')`,[org,month]);
  const {rows:[setting]}=await db.query('SELECT threshold_minor::text FROM sales.event_settings WHERE org_id=$1',[org]);
  const thresholdMinor=Number(setting?.threshold_minor??DEFAULT_THRESHOLD_MINOR), totalMinor=Number(sales.total);
  // A setting change alone never emits; the next order must cross from below the current threshold.
  if(totalMinor>=thresholdMinor && totalMinor-data.totalMinor<thresholdMinor) {
    const {rowCount}=await db.query('SELECT 1 FROM sales.event_threshold_months WHERE org_id=$1 AND month=$2',[org,month]);
    if(!rowCount) {
      const id=crypto.randomUUID();
      await insert(id,'sales.threshold_reached',thresholdReached.parse({month,totalMinor,thresholdMinor}));
      await db.query('INSERT INTO sales.event_threshold_months(org_id,month,event_id) VALUES($1,$2,$3)',[org,month,id]);
    }
  }
}

// Cursor positions are company- and event-bound, signed to reject guessed/foreign positions.
export async function cursorFor(orgId:string,name:string,position:string) {
  const text=btoa(JSON.stringify({orgId,name,position}));
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.BETTER_AUTH_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const mac=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(text));
  return text+'.'+btoa(String.fromCharCode(...new Uint8Array(mac)));
}
export async function cursorPosition(cursor:string,orgId:string,name:string) {
  try {
    const [body,mac,...extra]=cursor.split('.');
    const value=JSON.parse(atob(body));
    if(extra.length||value.orgId!==orgId||value.name!==name||!/^\d+$/.test(value.position))throw new Error();
    const expected=await cursorFor(orgId,name,value.position);
    const expectedMac=expected.split('.')[1];
    let diff=mac.length^expectedMac.length;
    for(let i=0;i<expectedMac.length;i++)diff|=expectedMac.charCodeAt(i)^(mac.charCodeAt(i)||0);
    if(diff)throw new Error();
    return value.position as string;
  } catch {throw new Error('Invalid event cursor.');}
}
export async function readEvents(ctx:TenantContext,name:string,after:string,limit=50,maxAgeMs?:number) {
  return forTenant(ctx,async(db,org)=>{
    const {rows}=await db.query<EventRow>(`SELECT * FROM sales.event_outbox WHERE org_id=$1 AND ($2='*' OR name=$2)
      AND position>$3::bigint ORDER BY position LIMIT $4`,[org,name,after,limit+1]);
    const hasMore=rows.length>limit, page=rows.slice(0,limit);
    const kept=page.filter(r=>maxAgeMs===undefined||new Date(r.occurred_at).getTime()>=Date.now()-maxAgeMs);
    const position=page.at(-1)?.position??after;
    return {rows:kept,position,hasMore,truncated:kept.length!==page.length};
  });
}
export async function headPosition(ctx:TenantContext,name:string) {
  return forTenant(ctx,async(db,org)=>{
    const {rows:[row]}=await db.query("SELECT coalesce(max(position),0)::text AS position FROM sales.event_outbox WHERE org_id=$1 AND ($2='*' OR name=$2)",[org,name]);
    return row.position as string;
  });
}
export async function lookupEvent(ctx:TenantContext,msg:QueuedEvent) {
  return forTenant(ctx,async(db,org)=>{
    const {rows:[row]}=await db.query<EventRow>('SELECT * FROM sales.event_outbox WHERE org_id=$1 AND event_id=$2',[org,msg.eventId]);
    if(!row||row.user_id!==msg.userId||row.request_id!==msg.requestId)throw new Error('Event envelope mismatch.');
    return row;
  });
}
