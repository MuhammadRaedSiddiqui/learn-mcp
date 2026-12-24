import { expect,it } from 'vitest';
import { env } from 'cloudflare:workers';
import { evictDurableObject,runInDurableObject } from 'cloudflare:test';
import { tenantObjectName } from '../src/tenant';
import { CALL_LIMIT,DRAFT_TTL,type Edit } from '../src/user-state';
import { setupAuth,request,token } from './fixtures';

function object(orgId:string=crypto.randomUUID(),userId:string=crypto.randomUUID()) {
  return env.USER_STATE.getByName(tenantObjectName({orgId,userId}));
}
function edit(revision:string|null=null):Edit {
  return {revision,supplierId:'pack',productId:'box',quantity:4,costMinor:125,operationKey:crypto.randomUUID()};
}

it('uses SQLite and isolates company and user, including after eviction',async()=>{
  expect(tenantObjectName({orgId:'one',userId:'sam'})).toBe('org:one:user:sam');
  const a=object('one','sam');
  await a.edit(edit());
  await runInDurableObject(a,async(_,ctx)=>{
    expect(ctx.storage.sql.exec('SELECT 1 AS n').one().n).toBe(1);
  });
  await evictDurableObject(a);
  expect((await object('one','sam').view())?.lines[0].quantity).toBe(4);
  expect(await object('one','lee').view()).toBeNull();
  expect(await object('two','sam').view()).toBeNull();
});

it('serializes competing edits, rejects another supplier and supports removal',async()=>{
  const s=object();
  const first=edit();
  const saved=await s.edit(first);
  expect(await s.edit(first)).toEqual(saved);
  const revision=(await s.view())!.revision;
  expect(await s.edit({...edit(revision),supplierId:'other'})).toHaveProperty('error');
  const edits=await Promise.all([6,9].map(quantity=>s.edit({...edit(revision),quantity})));
  expect(edits.filter(r=>'draft' in r)).toHaveLength(1);
  const current=(await s.view())!;
  expect(current.revision).not.toBe(revision);
  expect(current.lines).toHaveLength(1);
  expect(await s.edit({...edit(current.revision),quantity:0})).toEqual({draft:null});
  expect(await s.view()).toBeNull();
});

it('renews a 24-hour alarm on edit, never on reads, and rejects expired state even before alarm delivery',async()=>{
  const s=object();
  const start=Date.now();
  await s.edit(edit());
  const first=(await s.view())!;
  expect(first.expiresAt).toBeGreaterThanOrEqual(start+86400000);
  expect(first.expiresAt).toBeLessThanOrEqual(Date.now()+86400000);
  expect((await s.view())!.expiresAt).toBe(first.expiresAt);
  await runInDurableObject(s,async(_,ctx)=>{
    expect(await ctx.storage.getAlarm()).toBe(first.expiresAt);
    await ctx.storage.put('order',{draft:first,expiresAt:Date.now()+10000});
  });
  await s.edit({...edit(first.revision),productId:'tape'});
  const current=(await s.view())!;
  expect(current.lines).toHaveLength(2);
  await runInDurableObject(s,async(instance,ctx)=>{
    await instance.alarm();
    expect(await ctx.storage.getAlarm()).toBe(current.expiresAt);
    expect(current.expiresAt).toBeGreaterThan(Date.now()+DRAFT_TTL-10000);
    await ctx.storage.put('order',{draft:current,expiresAt:Date.now()-1});
  });
  expect(await s.view()).toBeNull();
  expect(await s.edit(edit(current.revision))).toHaveProperty('error');
  await runInDurableObject(s,async(instance,ctx)=>{
    await ctx.storage.put('order',{draft:current,expiresAt:Date.now()-1});
    await instance.alarm();
    expect(await ctx.storage.get('order')).toBeUndefined();
  });
});

it('locks only the reviewed snapshot and preserves a newer draft on late completion',async()=>{
  const s=object();
  await s.edit(edit());
  const a=(await s.view())!;
  expect(await s.reserve(a.revision,'pack',[])).toBe(false);
  expect(await s.reserve(a.revision,'pack',a.lines)).toBe(true);
  expect(await s.edit(edit(a.revision))).toHaveProperty('error');
  await s.complete(a.revision);
  expect(await s.view()).toBeNull();
  await s.edit(edit());
  await s.complete(a.revision);
  expect(await s.view()).not.toBeNull();
});

it('admits exactly 60 concurrent calls and resets after the minute',async()=>{
  const s=object('rate-a','sam');
  const results=await Promise.all(Array.from({length:CALL_LIMIT+8},()=>s.consume()));
  expect(results.filter(r=>r.allowed)).toHaveLength(60);
  expect(results.filter(r=>!r.allowed).every(r=>r.retryAfter>0&&r.retryAfter<=60)).toBe(true);
  expect((await object('rate-b','sam').consume()).allowed).toBe(true);
  expect((await object('rate-a','lee').consume()).allowed).toBe(true);
  await runInDurableObject(s,async(_,ctx)=>{
    await ctx.storage.put('rate',{start:Date.now()-60001,count:CALL_LIMIT});
  });
  expect((await s.consume()).allowed).toBe(true);
});

it('returns HTTP 429 and Retry-After for the exhausted caller only',async()=>{
  await setupAuth();
  const s=object('company-2','user-b');
  await runInDurableObject(s,async(_,ctx)=>{
    await ctx.storage.put('rate',{start:Date.now(),count:CALL_LIMIT});
  });
  const limited=await request('tools/list',{},await token('user-b','company-2'));
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect((await request('tools/list',{},await token('user-b','company-1'))).status).toBe(200);
});
