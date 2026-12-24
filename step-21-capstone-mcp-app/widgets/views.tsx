import React,{ useState } from 'react';
import { z } from 'zod';

type Props={data:unknown;call:(name:string,args:Record<string,unknown>)=>Promise<{
  isError?:boolean;structuredContent?:unknown;content?:{type:string;text?:string}[]
}>};
const product=z.object({sku:z.string(),name:z.string(),product_id:z.string()});
const level=product.extend({on_hand:z.number(),threshold:z.number(),unit:z.string()});
const code=z.string().regex(/^[A-Z]{3}$/);
const money=(minor:string|number,currency:string)=>new Intl.NumberFormat('en',{style:'currency',currency,
  minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(minor)/100);
function ErrorView(){return <p role="alert">Refresh this result in chat to see current inventory.</p>;}
function Item({name,sku}:{name:string;sku:string}){return <><strong>{name}</strong><small>{sku}</small></>;}
const page={nextOffset:z.number().nullable()};
export function Stock({data}:Props){
  const parsed=z.object({...page,rows:z.array(level)}).safeParse(data);
  const [low,setLow]=useState(false);
  if(!parsed.success)return <ErrorView/>;
  const {rows,nextOffset}=parsed.data;
  const shown=rows.filter(row=>!low||row.on_hand<=row.threshold);
  return <><div className="line"><h1>Stock levels</h1>
    <button aria-pressed={low} onClick={()=>setLow(!low)}>{low?'Show all on page':'Low stock only'}</button></div>
    <div className="scroll"><table><thead><tr><th>Product</th><th>On hand</th><th>Threshold</th><th>Status</th></tr></thead>
    <tbody>{shown.map(r=><tr key={r.product_id}><td><Item {...r}/></td><td>{r.on_hand} {r.unit}</td><td>{r.threshold}</td>
      <td>{r.on_hand<=r.threshold?<span className="badge warn">Reorder</span>:<span className="badge">In stock</span>}</td></tr>)}</tbody></table></div>
    {!shown.length&&<p>No matching items on this page.</p>}
    {nextOffset!==null&&<p>More products available. Ask for the next page at offset {nextOffset}.</p>}</>;
}

export function Dashboard({data}:Props){
  const parsed=z.object({products:z.number(),low_stock:z.number(),open_orders:z.number(),pending_minor:z.string(),currency:code}).safeParse(data);
  if(!parsed.success)return <ErrorView/>;
  const d=parsed.data;
  return <><h1>Inventory overview</h1><dl>{[
    ['Products',d.products],['At or below threshold',d.low_stock],['Open orders',d.open_orders],['Pending spend',money(d.pending_minor,d.currency)]
  ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  <p>Pending spend includes open purchase orders only.</p></>;
}

export function Order({data}:Props){
  const parsed=z.object({order_id:z.string(),supplier:z.string(),status:z.string(),currency:code,
    untrusted_notes:z.string(),total_minor:z.string(),lines:z.array(product.extend({quantity:z.number(),cost_minor:z.number()}))}).safeParse(data);
  if(!parsed.success)return <ErrorView/>;
  const d=parsed.data;
  return <><div className="line"><h1>Purchase order</h1><span className="badge">{d.status}</span></div>
    <strong>{d.supplier}</strong><small>{d.order_id}</small>
    <div className="scroll"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit cost</th><th>Subtotal</th></tr></thead>
    <tbody>{d.lines.map(l=><tr key={l.product_id}><td><Item {...l}/></td><td>{l.quantity}</td>
      <td>{money(l.cost_minor,d.currency)}</td><td>{money(l.quantity*l.cost_minor,d.currency)}</td></tr>)}</tbody></table></div>
    <div className="line total">Order total <strong>{money(d.total_minor,d.currency)}</strong></div>
    {d.untrusted_notes&&<aside><strong>Order notes</strong><p>{d.untrusted_notes}</p></aside>}</>;
}

const offer=level.extend({cost_minor:z.number(),currency:code});
const savedDraft=z.object({supplierId:z.string(),revision:z.string(),expiresAt:z.number(),
  lines:z.array(z.object({productId:z.string(),quantity:z.number(),costMinor:z.number()}))});
const challenge=z.object({confirmationToken:z.string(),requiredText:z.string(),preview:z.string()});
export function Reorder({data,call}:Props){
  const parsed=z.object({...page,supplierId:z.string(),supplierName:z.string(),rows:z.array(offer),draft:savedDraft.nullish()}).safeParse(data);
  const [amounts,setAmounts]=useState<Record<string,number>>({});
  const [key]=useState(()=>crypto.randomUUID());
  const [review,setReview]=useState<z.infer<typeof challenge>>();
  const [typed,setTyped]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [placed,setPlaced]=useState<unknown>();
  if(placed)return <Order data={placed} call={call}/>;
  if(!parsed.success)return <ErrorView/>;
  const {supplierId,supplierName,rows,nextOffset,draft}=parsed.data;
  const saved=draft?.supplierId===supplierId?draft:null;
  if(!rows.length)return <p>No quoted products. Check the supplier or page.</p>;
  const lines=saved?.lines??rows.filter(r=>amounts[r.product_id]>0).map(r=>({productId:r.product_id,quantity:amounts[r.product_id],costMinor:r.cost_minor}));
  const total=lines.reduce((n,l)=>n+l.quantity*l.costMinor,0);
  async function submit(){
    if(busy||!lines.length||lines.length>20||(review&&review.requiredText!==typed))return;
    setBusy(true);setError('');
    try{
      const result=await call('create_purchase_order',{supplierId,lines,operationKey:saved?.revision??key,
        ...(saved?{draftRevision:saved.revision}:{}),
        ...(review?{confirmationToken:review.confirmationToken,confirmationText:typed}:{})});
      if(result.isError || !result.structuredContent){
        const text=result.content?.find(c=>c.type==='text')?.text??'Request refused.';
        if(text.startsWith('{')){
          const check=challenge.safeParse(JSON.parse(text));
          if(check.success){setReview(check.data);return;}
        }
        setReview(undefined);setTyped('');setError(text);return;
      }
      setPlaced(result.structuredContent);
    }catch{setError('Check recent orders in chat before retrying. A manager must confirm this purchase.');}
    finally{setBusy(false);}
  }
  return <form onSubmit={e=>{e.preventDefault();void submit();}}><h1>Reorder stock</h1><p>Supplier · {supplierName}</p>
    {saved?<><strong>Saved draft</strong><p>Ask in chat to change a quantity or remove a line. Expires {new Date(saved.expiresAt).toLocaleString()}.</p>
      {saved.lines.map(l=><div className="offer" key={l.productId}><span>{rows.find(r=>r.product_id===l.productId)?.name??l.productId}</span>
        <strong>{l.quantity} × {money(l.costMinor,rows[0].currency)}</strong></div>)}</>:
    rows.map(r=><label key={r.product_id} className="offer"><span><Item {...r}/><small>{r.on_hand} on hand · {money(r.cost_minor,r.currency)} per {r.unit}</small></span>
      <input aria-label={'Quantity for '+r.name} type="number" min={0} max={100000} step={1} placeholder="0" disabled={busy||!!review}
      onChange={e=>setAmounts({...amounts,[r.product_id]:Number(e.target.value)})}/></label>)}
    {!saved&&<p>To keep quantities across messages, ask in chat to save a draft line.</p>}
    {!saved&&nextOffset!==null&&<p>More offers at offset {nextOffset}. Only selected lines on this page will be included.</p>}
    <div className="line total">Estimated total <strong>{money(total,rows[0].currency)}</strong></div>
    {review&&<fieldset><legend>Confirm purchase</legend><p>{review.preview} Type {review.requiredText} within five minutes to approve.</p>
      <label>Confirmation <input autoComplete="off" value={typed} onChange={e=>setTyped(e.target.value)}/></label>
      <button type="button" disabled={busy} onClick={()=>{setReview(undefined);setTyped('');}}>Edit quantities</button></fieldset>}
    <button className="primary" disabled={busy||!lines.length||lines.length>20||!!review&&review.requiredText!==typed}>
      {busy?'Checking…':review?'Confirm order':'Review order'}</button>
    {lines.length>20&&<p>Select up to 20 products per order.</p>}{error&&<p role="alert">{error}</p>}</form>;
}
