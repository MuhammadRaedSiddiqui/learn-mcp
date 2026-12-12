import { expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { tenantObjectName } from '../src/tenant';
import { DRAFT_TTL } from '../src/user-state';
const input = { customerId: 1, orderedOn: '2026-12-10', items: [{ productId: 1, quantity: 2 }] };
function object(orgId: string = crypto.randomUUID(), userId: string = crypto.randomUUID()) {
  return env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
}
it('routes the same user in two companies to distinct objects', async () => {
  const userId = crypto.randomUUID(); const a = object('company-a', userId), b = object('company-b', userId);
  expect(a.id.toString()).not.toBe(b.id.toString());
  await a.add(input); expect(await b.view()).toBeNull();
});
it('admits exactly 20 truly simultaneous writes and returns recovery time', async () => {
  const state = object();
  const results = await Promise.all(Array.from({ length: 60 }, () => state.consumeWrite()));
  expect(results.filter(r => r.allowed)).toHaveLength(20);
  expect(results.filter(r => !r.allowed)).toHaveLength(40);
  expect(results.filter(r => !r.allowed).every(r => r.retryAfterSeconds > 0 && r.retryAfterSeconds <= 60)).toBe(true);
});
it('resets the allowance at the next window', async () => {
  const state = object();
  await Promise.all(Array.from({ length: 20 }, () => state.consumeWrite()));
  expect((await state.consumeWrite()).allowed).toBe(false);
  await runInDurableObject(state, async (_, ctx) => { await ctx.storage.put('rate', { start: Date.now() - 60_001, count: 20 }); });
  expect((await state.consumeWrite()).allowed).toBe(true);
});
it('combines products, caps quantities and lines, and rejects changed customer', async () => {
  const state = object(); await state.add(input);
  expect((await state.add(input)).items[0].quantity).toBe(4);
  await runInDurableObject(state, async instance => { await expect(instance.add({ ...input, customerId: 2 })).rejects.toThrow(); });
  await runInDurableObject(state, async instance => { await expect(instance.add({ ...input, items: [{ productId: 1, quantity: 10_000 }] })).rejects.toThrow(); });
  await runInDurableObject(state, async instance => { await expect(instance.add({ ...input, items: Array.from({ length: 25 }, (_, i) => ({ productId: i + 2, quantity: 1 })) })).rejects.toThrow(); });
  expect((await state.view())?.items[0].quantity).toBe(4);
});
it('resets the alarm on changes and expires only after 24 untouched hours', async () => {
  const state = object(); await state.add(input);
  await runInDurableObject(state, async (_, ctx) => {
    const draft = await ctx.storage.get<{ touched: number }>('draft');
    expect(await ctx.storage.getAlarm()).toBe(draft!.touched + DRAFT_TTL);
    await ctx.storage.put('draft', { ...draft, touched: Date.now() - DRAFT_TTL - 1 });
  });
  await state.add(input);
  await runInDurableObject(state, async (instance, ctx) => {
    await instance.alarm(); expect(await ctx.storage.get('draft')).toBeDefined();
    const draft = await ctx.storage.get<Record<string, unknown>>('draft');
    await ctx.storage.put('draft', { ...draft, touched: Date.now() - DRAFT_TTL - 1 });
    await instance.alarm(); expect(await ctx.storage.get('draft')).toBeUndefined();
  });
});
it('freezes submissions, reserves one ID under concurrency and stores a receipt atomically', async () => {
  const state = object(); await state.add(input); const { draft } = await state.begin();
  await runInDurableObject(state, async instance => { await expect(instance.clear()).rejects.toThrow(); }); await runInDurableObject(state, async instance => { await expect(instance.add(input)).rejects.toThrow(); });
  const ids = await Promise.all([state.reserve(draft!.id, 10), state.reserve(draft!.id, 11)]);
  expect(ids[0]).toBe(ids[1]);
  const saved = { orderId: ids[0], orderedOn: input.orderedOn, lineCount: 1 };
  await state.complete(draft!.id, saved); expect(await state.view()).toBeNull();
  expect((await state.begin()).receipt).toEqual({ ...saved, draftId: draft!.id });
});
it('never reuses allocated IDs after a failed transaction', async () => {
  const state = object(); const ids = await Promise.all(Array.from({ length: 30 }, () => state.allocate(100)));
  expect(new Set(ids).size).toBe(30); expect(Math.min(...ids)).toBe(101);
  expect(await state.allocate(0)).toBe(131);
});
it('preserves an expired uncertain submission for recovery', async () => {
  const state = object(); await state.add(input); const { draft } = await state.begin();
  await state.reserve(draft!.id, 123);
  await runInDurableObject(state, async (instance, ctx) => {
    const frozen = await ctx.storage.get<Record<string, unknown>>('draft');
    await ctx.storage.put('draft', { ...frozen, touched: Date.now() - DRAFT_TTL - 1 });
    await instance.alarm();
  });
  expect(await state.view()).toBeNull(); await runInDurableObject(state, async instance => { await expect(instance.add(input)).rejects.toThrow(); });
  expect((await state.begin()).draft?.orderId).toBe(123);
});

it('keeps drafts and rate counts after the object is evicted', async () => {
  const state = object(); await state.add(input); await state.consumeWrite();
  const draft = await state.view();
  await evictDurableObject(state);
  expect(await state.view()).toEqual(draft);
  const calls = await Promise.all(Array.from({ length: 20 }, () => state.consumeWrite()));
  expect(calls.filter(r => r.allowed)).toHaveLength(19);
});
