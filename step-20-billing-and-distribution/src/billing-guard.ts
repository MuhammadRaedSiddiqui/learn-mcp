import type { ServerContext, CallToolResult } from '@modelcontextprotocol/server';
import { tenant } from './tenant';
import { limitMessage, usage } from './billing';
import { confirmationGate, confirmedTools } from './confirmation';
import { parseCsv, ImportInputError } from './imports';

const refuse = (text:string): CallToolResult => ({isError:true,content:[{type:'text',text}]});
export const reports = new Set(['start_sales_report','generate_sales_report']);
export async function billingGuard(name:string, input:Record<string,unknown>, context:ServerContext, task = false) {
  const report = reports.has(name);
  const importing = name === 'bulk_import_orders';
  let units = ['get_my_plan','upgrade_plan','tasks/cancel'].includes(name) ? 0 : 1;
  if (report) units = Number(input.months ?? 12);
  if (importing) {
    try { units = Math.ceil(parseCsv(String(input.csv)).length/50); }
    catch (error) { if (error instanceof ImportInputError) return refuse(error.message); throw error; }
  }
  if (report && !task && units>12) return refuse('Reports over 12 months require Tasks support for confirmation. Use start_sales_report for a standard year.');
  const actor = tenant();
  if (confirmedTools.has(name) || report) {
    const quote = await usage();
    if (quote.used+units>quote.limit) return refuse(limitMessage(quote,units));
    const costly = units >= 12 || units*10 >= quote.limit;
    if (confirmedTools.has(name) || costly || input.confirmationToken!==undefined || input.confirmationText!==undefined ||
        context.mcpReq.requestState()!==undefined || context.mcpReq.inputResponses!==undefined) {
      const pending = await confirmationGate(name,input,context,report || importing ? {
        description:`This uses ${units} of ${quote.limit} monthly units. Already used: ${quote.used}.`,
        binding:[quote.version,quote.reset,quote.limit,units].join('/')
      } : undefined);
      if (pending) return pending;
    }
    actor.billingVersion = quote.version;
  }
  const result = await usage(units);
  if (result.duplicate) return refuse('This operation was already admitted. Check its result before starting another.');
  if (!result.allowed) return refuse(limitMessage(result,units));
  actor.billingVersion = result.version;
  return null;
}
