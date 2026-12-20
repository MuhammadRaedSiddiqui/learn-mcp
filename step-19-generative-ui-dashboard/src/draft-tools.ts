import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { widgetUris } from './widgets';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createInput } from './order-schema';
import { tenant } from './tenant';
import { forTenant } from './postgres';
import { saveOrder, SalesInputError } from './orders';
import { draftInput, userState, writeLimit } from './user-state';
import { operationContext } from './confirmation';

const empty = z.strictObject({});
const draftSchema = createInput.safeExtend({ id: z.uuid(), touched: z.number(), orderId: z.number().int().positive().optional(), submitting: z.boolean().optional() });
const output = z.object({ draft: draftSchema.nullable().optional(), cleared: z.boolean().optional(), orderId: z.number().optional(), orderedOn: z.string().optional(), lineCount: z.number().optional(), draftId: z.string().optional() });
function result(data: Record<string, unknown>) {
  return { structuredContent: data, content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}
function failure(text: string) {
  return { isError: true as const, content: [{ type: 'text' as const, text }] };
}
async function run(write: boolean, action: () => Promise<Record<string, unknown>>) {
  try {
    return result(await action());
  } catch {
    return failure('Draft action could not be completed. Check the customer, date and product IDs (maximum 25 products, 10,000 units each). If submission was attempted, retry submit_draft to recover it before editing or clearing.');
  }
}
export function registerDraftTools(server: McpServer) {
  server.registerTool('add_to_draft', {
    description: "Build an order draft across messages; submit_draft saves the order. Use the same customer and date each time. Maximum 25 distinct products and 10,000 units per product. Repeated additions increase quantities.",
    inputSchema: createInput, outputSchema: output,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async input => run(true, async () => ({ draft: await userState().add(input) })));
  registerAppTool(server,'view_draft', {
    _meta:{ui:{resourceUri:widgetUris.dashboard}},
    description: 'Open a table and form to view your current saved draft without changing it or consuming the write allowance.',
    inputSchema: empty, outputSchema: output,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => run(false, async () => ({ draft: await userState().view() })));
  server.registerTool('clear_draft', {
    description: 'Discard your editable draft. A pending submission must be recovered with submit_draft first.',
    inputSchema: empty, outputSchema: output,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async () => run(true, async () => ({ ...await userState().clear(operationContext.getStore()?.confirmedTarget) })));
  server.registerTool('submit_draft', {
    description: "Place your draft as an order at current catalog prices, then clear it. Retry this tool after an uncertain response: the frozen draft ID and reserved order ID prevent duplicate orders. With no new draft, returns the last submission receipt.",
    inputSchema: empty, outputSchema: output,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => run(true, async () => {
    const state = userState();
    const { draft, receipt } = await state.begin(operationContext.getStore()?.confirmedTarget);
    if (!draft) { if (receipt) return receipt; throw new Error('No draft.'); }
    const saved = await forTenant(tenant(), (client, orgId) => saveOrder(client, orgId, draftInput(draft), {
      orderId: draft.orderId, reserve: id => state.reserve(draft.id, id),
    }), 'write').catch(async error => {
      if (error instanceof SalesInputError) await state.releaseInvalid(draft.id);
      throw error;
    });
    return state.complete(draft.id, saved);
  }));
}
