import { DurableObject, env } from 'cloudflare:workers';
import { tenant, tenantObjectName } from './tenant';

export const DRAFT_TTL = 24 * 60 * 60 * 1000;
export const CALL_LIMIT = 60;
type Line = { productId:string; quantity:number; costMinor:number };
export type Edit = Line & { supplierId:string; revision:string|null; operationKey:string };
export type Draft = {
  supplierId:string; revision:string; lines:Line[]; expiresAt:number;
  submittingUntil?:number;
};
type Snapshot = { draft:Draft|null; lastEdit?:Edit; receipt?:string; expiresAt:number };
type Change = {draft:Draft|null} | {error:string};
const stale = 'Draft changed or expired. Reopen show_reorder before editing.';

export function userState() {
  return env.USER_STATE.getByName(tenantObjectName(tenant()));
}

export class UserState extends DurableObject<Env> {

  // Only the latest challenge for an action is valid. Prune on issue so storage
  // is bounded by the request limit over five minutes, independent of draft alarms.
  async beginConfirmation(target:string,id:string,allowForm:boolean) {
    return this.ctx.storage.transaction(async tx=>{
      const now=Date.now();
      const pending=await tx.get<Record<string,{id:string;expires:number}>>('confirmations')??{};
      for (const [key,item] of Object.entries(pending)) if (item.expires<=now) delete pending[key];
      const form=allowForm && !pending[target];
      pending[target]={id,expires:now+300000};
      await tx.put('confirmations',pending);
      return form;
    });
  }

  async consumeConfirmation(target:string,id:string) {
    return this.ctx.storage.transaction(async tx=>{
      const pending=await tx.get<Record<string,{id:string;expires:number}>>('confirmations');
      const item=pending?.[target];
      if (!pending || !item || item.id!==id || item.expires<=Date.now()) return false;
      delete pending[target];
      await tx.put('confirmations',pending);
      return true;
    });
  }

  async consume() {
    return this.ctx.storage.transaction(async tx=>{
      const now=Date.now();
      let rate=await tx.get<{start:number;count:number}>('rate');
      if (!rate || now>=rate.start+60000) rate={start:now,count:0};
      if (rate.count>=CALL_LIMIT) {
        return {allowed:false,retryAfter:Math.max(1,Math.ceil((rate.start+60000-now)/1000))};
      }
      await tx.put('rate',{...rate,count:rate.count+1});
      return {allowed:true,retryAfter:0};
    });
  }

  // Access checks expiry too, in case the alarm has not yet run.
  private async load(tx:DurableObjectTransaction) {
    const state=await tx.get<Snapshot>('order');
    if (state && state.expiresAt<=Date.now()) {
      await tx.delete('order');
      return undefined;
    }
    return state;
  }

  async view() {
    return this.ctx.storage.transaction(async tx=>(await this.load(tx))?.draft ?? null);
  }

  async edit(input:Edit):Promise<Change> {
    return this.ctx.storage.transaction(async tx=>{
      const state=await this.load(tx);
      const draft=state?.draft;
      if (state?.lastEdit?.operationKey===input.operationKey) {
        return JSON.stringify(state.lastEdit)===JSON.stringify(input)
          ? {draft:draft??null} : {error:'Use a fresh operation key for a different edit.'};
      }
      if ((draft?.revision??null)!==input.revision) return {error:stale};
      if ((draft?.submittingUntil??0)>Date.now()) return {error:'Submission in progress. Check orders before retrying.'};
      if (draft && draft.supplierId!==input.supplierId) return {error:'Finish this supplier or remove its lines first.'};
      const lines=(draft?.lines??[]).filter(l=>l.productId!==input.productId);
      if (input.quantity===0 && lines.length===(draft?.lines.length??0)) return {error:'Product is not in this draft.'};
      if (input.quantity>0) lines.push({productId:input.productId,quantity:input.quantity,costMinor:input.costMinor});
      if (lines.length>20) return {error:'A draft can contain at most 20 products.'};
      const expiresAt=Date.now()+DRAFT_TTL;
      const next=lines.length ? {supplierId:input.supplierId,revision:crypto.randomUUID(),lines,expiresAt} : null;
      await tx.put('order',{draft:next,lastEdit:input,expiresAt});
      await tx.setAlarm(expiresAt);
      return {draft:next};
    });
  }

  // Lease the exact reviewed version. Neon deduplicates retries by this revision UUID.
  async reserve(revision:string,supplierId:string,lines:Line[]) {
    return this.ctx.storage.transaction(async tx=>{
      const state=await this.load(tx);
      if (state?.receipt===revision) return true;
      const draft=state?.draft;
      if (!draft || draft.revision!==revision || draft.supplierId!==supplierId ||
          draft.lines.length!==lines.length || !draft.lines.every(l=>lines.some(r=>
            r.productId===l.productId && r.quantity===l.quantity && r.costMinor===l.costMinor))) return false;
      draft.submittingUntil=Date.now()+60000;
      await tx.put('order',state);
      return true;
    });
  }

  async complete(revision:string) {
    await this.ctx.storage.transaction(async tx=>{
      const state=await this.load(tx);
      if (state?.draft?.revision===revision) {
        await tx.put('order',{draft:null,receipt:revision,expiresAt:state.expiresAt});
      }
    });
  }

  async alarm() {
    await this.ctx.storage.transaction(async tx=>{
      const state=await this.load(tx);
      if (state) await tx.setAlarm(state.expiresAt);
    });
  }
}
