import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { startImport, importStatus, ImportInputError } from './imports';
const id = z.uuid();
// Branch descriptions prevent Zod from compacting anyOf into a type array.
const importReason = z.union([
  z.string().describe('Why the import was refused.'),
  z.null().describe('The import has no refusal reason.'),
]);
async function run(action: () => Promise<object>) {
  try { const data = await action(); return { structuredContent: { ...data }, content: [{ type: 'text' as const, text: JSON.stringify(data) }] }; }
  catch (error) { return { isError: true, content: [{ type: 'text' as const, text: error instanceof ImportInputError ? error.message : 'Import database unavailable. If starting an import returned no ID, check with your administrator before repeating the request.' }] }; }
}
export function registerImportTools(server: McpServer) {
  server.registerTool('bulk_import_orders', {
    description: 'Admin only: enqueue 1–1,000 single-line orders from CSV (maximum 32,768 UTF-8 bytes). Header: customer_id,ordered_on,product_id,quantity. Uses existing company customer/product IDs and catalog prices. Returns an import ID; poll get_import_status. Repeating this tool starts a NEW import.',
    inputSchema: z.strictObject({ csv: z.string().max(32768, { error: 'CSV exceeds 32,768 characters. Maximum payload is 32,768 UTF-8 bytes; split it into smaller imports.' }) }),
    outputSchema: z.object({ importId: id, totalRows: z.number().int(), warning: z.string().optional() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ csv }) => run(() => startImport(csv)));
  server.registerTool('get_import_status', {
    description: 'Read only your own import status. Reports completed and failed rows, finished/refused flags and at most 10 failure reasons, with the omitted count. Row numbers exclude the CSV header.',
    inputSchema: z.strictObject({ importId: id }),
    outputSchema: z.object({ importId: id, totalRows: z.number(), rowsDone: z.number(), rowsFailed: z.number(), finished: z.boolean(), refused: z.boolean(), reason: importReason, failures: z.array(z.object({ row: z.number(), reason: z.string() })), failuresOmitted: z.number() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ importId }) => run(() => importStatus(importId)));
}
