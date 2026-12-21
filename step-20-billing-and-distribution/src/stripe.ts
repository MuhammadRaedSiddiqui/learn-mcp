import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { billingRoute, forTenant } from './postgres';
import { requireAuthority } from './authority';
import { listed, type Plan } from './billing';
import type { TenantContext } from './tenant';

type Settings = Pick<Env,'STRIPE_SECRET_KEY'|'STRIPE_WEBHOOK_SECRET'|'STRIPE_PRO_PRICE_ID'|'STRIPE_TEAM_PRICE_ID'|'BETTER_AUTH_URL'>;
export const paid = z.enum(['pro','team']);
type Paid = z.infer<typeof paid>;
const STRIPE_API_VERSION = '2026-12-16.endive';
const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9_]+$/);
const subscriptionId = z.string().regex(/^sub_[A-Za-z0-9_]+$/);
const subscription = z.object({id:subscriptionId, status:z.string(), livemode:z.literal(false),
  items:z.object({data:z.array(z.object({price:z.object({id:z.string()})}))})});
function price(settings: Settings, plan: Paid) {
  const id = plan === 'pro' ? settings.STRIPE_PRO_PRICE_ID : settings.STRIPE_TEAM_PRICE_ID;
  if (!/^price_[a-zA-Z0-9]+$/.test(id) || settings.STRIPE_PRO_PRICE_ID === settings.STRIPE_TEAM_PRICE_ID) throw Error('Invalid catalog');
  return id;
}
async function stripe(settings: Settings, path: string, send: typeof fetch, body?: URLSearchParams, key?: string) {
  if (!/^sk_test_[a-zA-Z0-9]+$/.test(settings.STRIPE_SECRET_KEY)) throw Error('Stripe test mode required');
  const response = await send('https://api.stripe.com/v1/'+path,{
    method:body ? 'POST' : 'GET', redirect:'error', body,
    headers:{
      Authorization:'Bearer '+settings.STRIPE_SECRET_KEY,
      'Stripe-Version': STRIPE_API_VERSION,
      ...(key ? {'Idempotency-Key':key} : {})
    },
    signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) throw Error('Payment provider unavailable');
  return response.json();
}
export async function checkout(actor: TenantContext, plan: Paid, settings: Settings = env, send: typeof fetch = fetch) {
  if (listed() || actor.role !== 'admin') throw Error('Company admin required');
  await requireAuthority(actor,'admin');
  const origin = new URL(settings.BETTER_AUTH_URL).origin;
  const params = new URLSearchParams({mode:'subscription','line_items[0][price]':price(settings,plan),
    'line_items[0][quantity]':'1', success_url:origin+'/billing/return',cancel_url:origin+'/billing'});
  return forTenant(actor, async (db,org) => {
    // Serialize company checkouts and avoid selling a second subscription.
    await db.query('INSERT INTO sales.billing_plans(org_id) VALUES($1) ON CONFLICT DO NOTHING',[org]);
    const {rows:[current]} = await db.query('SELECT subscription_id,terminated FROM sales.billing_plans WHERE org_id=$1 FOR UPDATE',[org]);
    if (current.subscription_id && !current.terminated) throw Error('Existing subscription');
    const previous = await db.query("SELECT session_id,plan FROM sales.billing_sessions WHERE org_id=$1 AND subscription_id IS NULL AND expires_at > now()", [org]);
    await requireAuthority(actor,'admin');
    // A URL prompt can leave an open session behind. Resume only this company's
    // selected plan, using the stored ID and a fresh provider-verified URL.
    if (previous.rowCount) {
      const pending = previous.rows[0];
      if (previous.rowCount !== 1 || pending.plan !== plan) throw Error('Checkout pending');
      const id = sessionId.parse(pending.session_id);
      const open = z.object({id:z.literal(id),livemode:z.literal(false),status:z.literal('open'),
        mode:z.literal('subscription'),url:z.url()}).parse(await stripe(settings,'checkout/sessions/'+id,send));
      if (new URL(open.url).origin !== 'https://checkout.stripe.com') throw Error('Invalid Checkout URL');
      return open.url;
    }
    const session = z.object({id:sessionId,livemode:z.literal(false),url:z.url(),expires_at:z.number().int()})
      .parse(await stripe(settings,'checkout/sessions',send,params,actor.requestId));
    if (new URL(session.url).origin !== 'https://checkout.stripe.com') throw Error('Invalid Checkout URL');
    await db.query('INSERT INTO sales.billing_sessions(org_id,session_id,plan,expires_at) VALUES($1,$2,$3,to_timestamp($4))',
      [org,session.id,plan,session.expires_at]);
    return session.url;
  },'write');
}

async function verifiedBytes(request: Request, secret: string) {
  if (!secret || request.method !== 'POST') return;
  const parts = request.headers.get('stripe-signature')?.split(',').map(p=>p.trim()) ?? [];
  const time = parts.find(p=>p.startsWith('t='))?.slice(2);
  if (!time || !/^\d+$/.test(time) || Math.abs(Date.now()/1000-Number(time))>300) return;
  const reader = request.body?.getReader();
  if (!reader) return;
  const encoder = new TextEncoder(), prefix = encoder.encode(time+'.');
  const bytes = new Uint8Array(512*1024);
  bytes.set(prefix);
  let size = prefix.length;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (size+value.length>bytes.length) { await reader.cancel(); return; }
    bytes.set(value,size);
    size += value.length;
  }
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  for (const part of parts) {
    if (!/^v1=[a-f0-9]{64}$/i.test(part)) continue;
    const signature = Uint8Array.from(part.slice(3).match(/../g)!,pair=>parseInt(pair,16));
    if (await crypto.subtle.verify('HMAC',key,signature,bytes.subarray(0,size))) return bytes.subarray(prefix.length,size);
  }
}

const eventSchema = z.object({id:z.string().regex(/^evt_[A-Za-z0-9_]+$/),type:z.string(),created:z.number().int().positive(),
  livemode:z.literal(false),data:z.object({object:z.object({id:z.string()}).passthrough()})});
const completed = z.object({id:sessionId,subscription:subscriptionId,mode:z.literal('subscription'),
  livemode:z.literal(false),payment_status:z.literal('paid')});
function activePlan(sub: z.infer<typeof subscription>, settings: Settings): Plan {
  if (sub.status !== 'active' || sub.items.data.length !== 1) return 'free';
  const id = sub.items.data[0].price.id;
  return id === price(settings,'pro') ? 'pro' : id === price(settings,'team') ? 'team' : 'free';
}
export async function webhook(request: Request, settings: Settings = env, send: typeof fetch = fetch) {
  const ok = () => new Response(null,{status:200});
  const invalid = () => new Response('Invalid test webhook',{status:400});
  let event: z.infer<typeof eventSchema>;
  try {
    const raw = await verifiedBytes(request, settings.STRIPE_WEBHOOK_SECRET);
    if (!raw) return invalid();
    event = eventSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)));
  } catch { return invalid(); }
  const object = event.data.object;
  const checkoutEvent = ['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type);
  const deleted = event.type === 'customer.subscription.deleted';
  if (!checkoutEvent && !deleted && event.type !== 'customer.subscription.updated') return ok();
  if (checkoutEvent && object.payment_status === 'unpaid') return ok();
  const session = checkoutEvent ? completed.safeParse(object) : null;
  const sub = !checkoutEvent ? subscription.safeParse(object) : null;
  if (session && !session.success || sub && !sub.success) return invalid();
  const sid = session?.data?.subscription ?? sub!.data!.id;
  try {
    const actor = await billingRoute(object.id);
    // Subscription notifications can arrive before the session link commits.
    if (!actor) return new Response('Unknown billing reference',{status:503});
    await forTenant(actor,async (db,org) => {
      const {rows:[current]} = await db.query('SELECT * FROM sales.billing_plans WHERE org_id=$1 FOR UPDATE',[org]);
      if (!current) throw Error('Missing account');
      const inserted = await db.query('INSERT INTO sales.billing_events VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[org,event.id,event.created]);
      if (!inserted.rowCount) return;
      let plan: Plan;
      let terminated = deleted;
      if (session?.data) {
        const {rows:[saved]} = await db.query(`UPDATE sales.billing_sessions SET subscription_id=$3
          WHERE org_id=$1 AND session_id=$2 AND (subscription_id IS NULL OR subscription_id=$3) RETURNING plan`,[org,object.id,sid]);
        if (!saved) throw Error('Session mismatch');
        if (current.subscription_id === sid || current.subscription_id && !current.terminated) return;
        plan = paid.parse(saved.plan);
      } else {
        if (current.subscription_id !== sid || current.terminated) return;
        let state = sub!.data!;
        if (!deleted && event.created === Number(current.last_event)) {
          // Stripe timestamps have only second precision. Read canonical state on ties.
          state = subscription.parse(await stripe(settings,'subscriptions/'+sid,send));
          if (state.id !== sid) throw Error('Subscription mismatch');
        }
        terminated ||= ['canceled','incomplete_expired'].includes(state.status);
        plan = terminated ? 'free' : activePlan(state,settings);
      }
      if (event.created < Number(current.last_event)) return;
      await db.query(`UPDATE sales.billing_plans SET plan=$2,subscription_id=$3,last_event=$4,terminated=$5,
        version=version + CASE WHEN plan<>$2 OR terminated<>$5 THEN 1 ELSE 0 END WHERE org_id=$1`,
        [org,plan,sid,event.created,terminated]);
    },'write');
    return ok();
  } catch { return new Response('Retry webhook',{status:503}); }
}
