import { inputRequired, type McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { tenant } from './tenant';
import { listed, usage } from './billing';
import { checkout, paid } from './stripe';
import { requestStateCodec, CONFIRMATION_SECONDS } from './confirmation';
import { widgetUris } from './widgets';

const output = z.object({ used:z.number().int(),limit:z.number().int(),reset:z.iso.datetime() });
const receipt = z.object({status:z.enum(['open','pending']),url:z.url().optional()});
export function registerBilling(server:McpServer) {
  const hidden = listed();
  registerAppTool(server,'get_my_plan',{
    description: hidden ? 'Show current company usage and reset time in a widget.' : 'Show your company plan, usage and reset time in a widget.',
    inputSchema:z.strictObject({}), outputSchema:hidden ? output : output.extend({plan:z.enum(['free','pro','team'])}),
    _meta:{ui:{resourceUri:widgetUris.usage}},
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },async()=>{
    const {used,limit,reset,plan} = await usage();
    return {structuredContent:{used,limit,reset,...(hidden ? {} : {plan})},
      content:[{type:'text' as const,text:`${hidden ? '' : plan+' · '}${used} of ${limit} monthly units used. Resets ${reset}.`}]};
  });
  if (hidden) return;
  server.registerTool('upgrade_plan',{
    description:'Company owner or admin only. Open test Stripe Checkout externally for Pro ($19/month) or Team ($59/month). Check get_my_plan after payment.',
    inputSchema:z.strictObject({plan:paid}),outputSchema:receipt,
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}
  },async({plan},ctx)=>{
    const billing = new URL('/billing',env.BETTER_AUTH_URL).href;
    const link = 'Open this link outside the chat: ' + billing;
    if (ctx.mcpReq.requestState() !== undefined || ctx.mcpReq.inputResponses !== undefined) {
      return {structuredContent:{status:'pending' as const},content:[{type:'text' as const,
        text:link+'\nPayment is not confirmed here. Check get_my_plan for the current allowance.'}]};
    }
    const caps = z.object({'io.modelcontextprotocol/clientCapabilities':z.object({
      elicitation:z.object({url:z.object({})})})}).safeParse(ctx.mcpReq.envelope);
    if (caps.success) {
      const url = await checkout(tenant(),plan);
      const nonce = crypto.randomUUID();
      const requestState = await requestStateCodec().mint({nonce,target:'checkout',expiresAt:Date.now()+CONFIRMATION_SECONDS*1000},ctx);
      return inputRequired({requestState,inputRequests:{payment:{method:'elicitation/create',params:{
        mode:'url',url,elicitationId:nonce,message:'Open Stripe test Checkout outside chat. Never enter card details here.'
      }}}});
    }
    return {structuredContent:{status:'open' as const,url:billing},content:[{type:'text' as const,text:link}]};
  });
}
