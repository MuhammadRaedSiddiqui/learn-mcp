import { createRequestStateCodec, inputRequired, type ServerContext } from '@modelcontextprotocol/server';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { digest } from './canonical';
import { tenant } from './tenant';
import { InventoryError } from './database';
import { userState } from './user-state';

export const fields = {
  confirmationToken: z.string().max(4096).nullish().describe('Omit until the user approves the preview. Copy confirmationToken exactly.'),
  confirmationText: z.string().max(30).nullish().describe('After explicit approval only, copy requiredText from the same preview.'),
};
const schema = z.strictObject({ id:z.uuid(), form:z.boolean(), target: z.string().length(64), word: z.string().max(30) });
function codec() {
  return createRequestStateCodec<z.infer<typeof schema>>({
    key: env.REQUEST_STATE_HMAC_KEY, ttlSeconds: 300,
    bind: () => JSON.stringify([env.BETTER_AUTH_URL,tenant().orgId,tenant().userId]),
  });
}
export async function verifyRequestState(state: string, ctx: ServerContext) {
  return schema.parse(await codec().verify(state,ctx));
}

const invalid='Confirmation expired, already used or changed. Request a new preview.';
const formCapability=z.object({
  'io.modelcontextprotocol/clientCapabilities':z.object({
    elicitation:z.object({form:z.object({})}),
  }),
});

export async function confirm(name:string,input:Record<string,unknown>,message:string,ctx:ServerContext) {
  const {confirmationToken,confirmationText,...args}=input;
  // Includes operation key, revision, and the current server-side preview.
  const target=await digest([name,args,message]);
  const raw=ctx.mcpReq.requestState<z.infer<typeof schema> | string>();
  const answers=ctx.mcpReq.inputResponses;
  const answer=z.object({action:z.string(),content:z.unknown().optional()}).safeParse(answers?.confirm);
  const declined=answer.success && answer.data.action==='decline';
  const plain=!!confirmationToken;
  const store=userState();

  if (plain || raw!==undefined) {
    let state:z.infer<typeof schema>;
    try {
      if (plain && (raw!==undefined || answers?.confirm!==undefined)) throw Error();
      state=plain ? await verifyRequestState(String(confirmationToken),ctx)
        : typeof raw==='string' ? await verifyRequestState(raw,ctx) : schema.parse(raw);
      if (state.target!==target || state.form===plain) throw Error();
    } catch { throw new InventoryError(invalid); }

    const accepted=answer.success && answer.data.action==='accept';
    const typed=plain ? confirmationText : accepted ?
      z.object({confirmation:z.string()}).safeParse(answer.data.content).data?.confirmation : undefined;
    if (typed && typed!==state.word) throw new InventoryError(invalid);
    // Atomically retire native state even on decline or a failed form round.
    if (!await store.consumeConfirmation(target,state.id)) throw new InventoryError(invalid);
    if (typed===state.word) return;
  }
  if (declined) throw new InventoryError('Confirmation declined. No change was made.');

  // Stateless clients can only use a form explicitly advertised on this call.
  // A dropped form may produce no callback at all. An identical fresh call
  // while the challenge is pending replaces it with a plain preview.
  const canPrompt=raw===undefined && !plain && !confirmationText &&
    !answers?.confirm && !ctx.mcpReq.droppedInputResponseKeys?.length &&
    formCapability.safeParse(ctx.mcpReq.envelope).success;
  const id=crypto.randomUUID();
  const form=await store.beginConfirmation(target,id,canPrompt);
  const word='CONFIRM-'+crypto.randomUUID().slice(0,8);
  const state=await codec().mint({target,word,id,form},ctx);
  if (form) {
    return inputRequired({requestState:state,inputRequests:{confirm:{method:'elicitation/create',params:{
      mode:'form',message:message+' To approve, type '+word+' within five minutes.',
      requestedSchema:{type:'object',properties:{
        confirmation:{type:'string',title:'Type '+word,maxLength:30},
      },required:['confirmation']},
    }}}});
  }
  const prompt=message+' Nothing has changed. Ask the user for confirmation and wait. '+
    'Only after the user says yes, call the same tool ('+name+') again within five minutes with the same arguments, '+
    'copying confirmationToken and setting confirmationText to requiredText. Never approve automatically.';
  return {content:[{type:'text' as const,text:JSON.stringify({
    message:prompt,preview:message,confirmationRequired:true,confirmationToken:state,requiredText:word,
  })}]};
}
