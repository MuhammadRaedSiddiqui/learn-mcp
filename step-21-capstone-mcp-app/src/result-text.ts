// Text-only clients need stable lookup keys. Never stringify a tool result or a whole row.
// Only explicitly named scalar fields may cross this boundary, including on write receipts.
type Row = Record<string,unknown>;
const columns = [
  'order_id','status','supplier_id','supplier','name','terms','contact',
  'product_id','sku','unit','on_hand','threshold','low','quantity','cost_minor',
  'total_minor','currency','movement_id','delta','products','low_stock','open_orders','pending_minor',
  'supplierId','supplierName','productId','revision','costMinor','expiresAt',
] as const;

function facts(row:Row) {
  const parts:string[]=[];
  for (const key of columns) {
    const value=row[key];
    if (!['string','number','boolean'].includes(typeof value)) continue;
    const clean=String(value).replace(/[\s\u0000-\u001f\u007f|]+/gu,' ').trim();
    const limit=key==='terms'?140:96;
    parts.push(key+'='+(clean.length>limit?clean.slice(0,limit-1)+'…':clean));
  }
  return parts.join(' | ');
}

export const TEXT_LIMIT=4096;
export function resultText(summary:string,data:Row) {
  const header=facts(data);
  let text=summary+(header?'\n'+header:'');
  const draft=data.draft as Row|null|undefined;
  if (draft) {
    text+='\nDraft: '+facts(draft);
    for (const line of draft.lines as Row[]) text+='\n'+facts(line);
  }
  const page=Array.isArray(data.rows);
  const rows:Row[]=page?data.rows as Row[]:Array.isArray(data.lines)?data.lines:[];
  if (page && !rows.length) text+='\nNo matching items.';
  let next=data.nextOffset;
  for (const [index,row] of rows.entries()) {
    const line=facts(row);
    // Stop at a complete row so the next request can start with the first unseen ID.
    if (text.length+line.length>TEXT_LIMIT-100) {
      if (!page) return text+'\nMore lines in the structured order card.';
      next=Number(data.offset??0)+index;
      break;
    }
    text+='\n'+line;
  }
  if (typeof next==='number') text+='\nMore results: repeat with offset='+next+'.';
  return text;
}
