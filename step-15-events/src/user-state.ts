import { DurableObject, env } from 'cloudflare:workers';
import { tenant, tenantObjectName, tenantKey } from './tenant';
import { createInput, createOutput } from './order-schema';
import type { z } from 'zod';

export type OrderInput = z.infer<typeof createInput>;
export type OrderResult = z.infer<typeof createOutput>;
export const DRAFT_TTL = 24 * 60 * 60 * 1000;
type Draft = OrderInput & { id: string; touched: number; orderId?: number; submitting?: boolean };

export class UserState extends DurableObject<Env> {
  async consumeWrite() {
    return this.ctx.storage.transaction(async storage => {
      const now = Date.now();
      let window = await storage.get<{ start: number; count: number }>('rate');
      if (!window || now >= window.start + 60_000) window = { start: now, count: 0 };
      if (window.count >= 20) return { allowed: false, retryAfterSeconds: Math.ceil((window.start + 60_000 - now) / 1000) };
      window.count++;
      await storage.put('rate', window);
      return { allowed: true, retryAfterSeconds: 0 };
    });
  }

  async view() { return (await this.ctx.storage.get<Draft>('draft')) ?? null; }

  async add(input: OrderInput) {
    const data = createInput.parse(input);
    return this.ctx.storage.transaction(async storage => {
      if (await storage.get('pending')) throw new Error('Recover the pending submission first.');
      const old = await storage.get<Draft>('draft');
      if (old?.submitting) throw new Error('Submission is pending. Retry submit_draft before editing.');
      if (old && (old.customerId !== data.customerId || old.orderedOn !== data.orderedOn)) throw new Error('Use the same customer and date, or clear the draft first.');
      const items = [...(old?.items ?? [])];
      for (const item of data.items) {
        const existing = items.find(line => line.productId === item.productId);
        if (existing) existing.quantity += item.quantity;
        else items.push({ ...item });
      }
      const validated = createInput.parse({ ...data, items });
      const draft: Draft = { ...validated, id: old?.id ?? crypto.randomUUID(), touched: Date.now() };
      await storage.put('draft', draft);
      await storage.setAlarm(draft.touched + DRAFT_TTL);
      return draft;
    });
  }

  async clear() {
    return this.ctx.storage.transaction(async storage => {
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (draft?.submitting) throw new Error('Submission is pending. Retry submit_draft before clearing.');
      await storage.delete('draft');
      await storage.deleteAlarm();
      return { cleared: true as const };
    });
  }

  async begin() {
    return this.ctx.storage.transaction(async storage => {
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (!draft) return { draft: null, receipt: await storage.get<OrderResult & { draftId: string }>('receipt') ?? null };
      createInput.parse(draftInput(draft));
      draft.submitting = true;
      draft.touched = Date.now();
      await storage.put('draft', draft);
      await storage.setAlarm(draft.touched + DRAFT_TTL);
      return { draft, receipt: null };
    });
  }

  async reserve(draftId: string, orderId: number) {
    return this.ctx.storage.transaction(async storage => {
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (!draft || draft.id !== draftId || !draft.submitting) throw new Error('Draft changed.');
      draft.orderId ??= orderId;
      draft.touched = Date.now();
      await storage.put('draft', draft);
      await storage.setAlarm(draft.touched + DRAFT_TTL);
      return draft.orderId;
    });
  }

  // Used only on the company-scoped allocator object. Never decrement/reuse IDs.
  async allocate(databaseMaximum: number) {
    return this.ctx.storage.transaction(async storage => {
      const next = Math.max(await storage.get<number>('sequence') ?? 0, databaseMaximum) + 1;
      if (next > 2_147_483_647) throw new Error('Order ID capacity reached.');
      await storage.put('sequence', next);
      return next;
    });
  }

  async releaseInvalid(draftId: string) {
    await this.ctx.storage.transaction(async storage => {
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (draft?.id !== draftId) return;
      draft.submitting = false;
      draft.touched = Date.now();
      await storage.put('draft', draft);
      await storage.delete('pending');
      await storage.setAlarm(draft.touched + DRAFT_TTL);
    });
  }

  async complete(draftId: string, result: OrderResult) {
    return this.ctx.storage.transaction(async storage => {
      const previous = await storage.get<OrderResult & { draftId: string }>('receipt');
      if (previous?.draftId === draftId) return previous;
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (!draft || draft.id !== draftId || draft.orderId !== result.orderId) throw new Error('Draft receipt mismatch.');
      const receipt = { ...createOutput.parse(result), draftId };
      await storage.put('receipt', receipt);
      await storage.delete('draft');
      await storage.delete('pending');
      await storage.deleteAlarm();
      return receipt;
    });
  }

  async alarm() {
    await this.ctx.storage.transaction(async storage => {
      const draft = await storage.get<Draft>('draft') ?? await storage.get<Draft>('pending');
      if (!draft) return;
      if (draft.touched + DRAFT_TTL > Date.now()) { await storage.setAlarm(draft.touched + DRAFT_TTL); return; }
      // Preserve the frozen submission for recovery after an uncertain Neon commit.
      // Its editable draft expires; the recovery record must never lose its ID.
      if (draft.submitting) await storage.put('pending', draft);
      await storage.delete('draft');
    });
  }
}

export function draftInput(draft: OrderInput): OrderInput {
  return { customerId: draft.customerId, orderedOn: draft.orderedOn, items: draft.items };
}
export function userState() {
  return env.USER_STATE.getByName(tenantObjectName(tenant()));
}
export function orderSequence() {
  return env.USER_STATE.getByName(tenantKey(tenant(), 'order-sequence'));
}
export async function writeLimit() {
  const limit = await userState().consumeWrite();
  if (!limit.allowed) return `Write-tool limit reached (20 per minute). Try again in ${limit.retryAfterSeconds} seconds. Retrying sooner will not work.`;
  return null;
}
