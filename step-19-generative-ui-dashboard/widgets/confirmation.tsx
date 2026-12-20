import React,{useState} from 'react';
import {z} from 'zod';
import type {Bridge} from './main';

const challenge=z.object({
  confirmationRequired:z.literal(true),requiredText:z.string().min(1).max(120),
  confirmationToken:z.string().max(4096),message:z.string().max(2000),
});
type Pending=z.infer<typeof challenge>;
type Props={
  bridge:Pick<Bridge,'callServerTool'>;
  name:'submit_draft'|'approve_report';
  input:Record<string,unknown>;
  done:(result:Record<string,unknown>)=>void;
};
// Approval is checked by the same server callback as chat, even for a stale widget.
export function ConfirmAction({bridge,name,input,done}:Props){
  const [pending,setPending]=useState<Pending>();
  const [typed,setTyped]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function send(){
    if(busy||(pending&&typed!==pending.requiredText))return;
    setBusy(true);setError('');
    try{
      const result=await bridge.callServerTool({name,arguments:pending?
        {...input,confirmationToken:pending.confirmationToken,confirmationText:typed}:input});
      setPending(undefined);setTyped('');
      if(result.isError){
        const text=result.content?.find(item=>item.type==='text')?.text??'Action refused.';
        if(text.startsWith('{')){
          const check=challenge.safeParse(JSON.parse(text));
          if(check.success){setPending(check.data);return;}
        }
        setError(text);return;
      }
      if(!result.structuredContent)throw Error();
      done(result.structuredContent);
    }catch{setError('Check the current status before retrying.');}
    finally{setBusy(false);}
  }
  return <>{pending?<fieldset><legend>Confirm action</legend><p>{pending.message}</p>
    <label>Type {pending.requiredText}<input value={typed} onChange={e=>setTyped(e.target.value)}/></label>
    <button disabled={busy||typed!==pending.requiredText} onClick={send}>Confirm</button>{' '}
    <button disabled={busy} onClick={()=>{setPending(undefined);setTyped('');}}>Cancel</button>
  </fieldset>:<button disabled={busy} onClick={send}>{name==='approve_report'?'Review publication (admin)':'Review and submit'}</button>}
  {error&&<p role="alert">{error}</p>}</>;
}
