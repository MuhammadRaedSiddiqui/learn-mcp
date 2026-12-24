import { z } from 'zod';
import { tenant } from './tenant';
import { InventoryError, type Query } from './database';
import { digest } from './canonical';
import { fields } from './confirmation';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const page = { offset:z.number().int().min(0).max(1000000).default(0), limit:z.number().int().min(1).max(50).default(20) };
export const catalog = z.strictObject({...page,sku:z.string().trim().min(1).max(80).optional()});
export const stock = catalog.extend({lowOnly:z.boolean().default(false)});
export const suppliers = z.strictObject({...page,supplierId:id.optional()});
export const orders = z.strictObject({...page,status:z.enum(['open','cancelled','received']).optional()});
export const reorder = z.strictObject({...page,supplierId:id.optional().describe('Use supplier_id from list_suppliers. Required unless resuming a draft.')});
export const editLine = z.strictObject({
  supplierId:id, productId:id, quantity:z.number().int().min(0).max(100000),
  revision:z.uuid().nullable(), operationKey:z.uuid(), ...fields,
});
export const order = z.strictObject({orderId:z.uuid()});
export const close = order.extend(fields);
export const adjustment = z.strictObject({
  productId:id, delta:z.number().int().min(-1000000).max(1000000).refine(n=>n!==0),
  reason:z.string().trim().min(1).max(200), operationKey:z.uuid(), ...fields,
});
export const line = z.strictObject({productId:id,quantity:z.number().int().min(1).max(100000),
  costMinor:z.number().int().min(0).max(100000000)});
export const purchase = z.strictObject({
  supplierId:id,operationKey:z.uuid(),draftRevision:z.uuid().optional(),notes:z.string().max(500).default(''),
  lines:z.array(line).min(1).max(20).refine(lines=>new Set(lines.map(l=>l.productId)).size===lines.length,
    'Combine duplicate products into one line.'), ...fields,
});

export async function paged(q:Query, sql:string, params:unknown[], p:z.infer<typeof orders>) {
  const rows = await q(sql + ' LIMIT $' + (params.length+1) + ' OFFSET $' + (params.length+2),
    [...params,p.limit+1,p.offset]);
  return {rows:rows.slice(0,p.limit), offset:p.offset, nextOffset:rows.length>p.limit?p.offset+p.limit:null};
}

const levels = `WITH levels AS (
  SELECT p.org_id,p.product_id,p.sku,p.name,p.unit,coalesce(p.threshold,c.default_threshold) AS threshold,
    coalesce(sum(m.delta),0)::float8 AS on_hand
  FROM inventory.products p JOIN inventory.company_settings c USING(org_id)
  LEFT JOIN inventory.stock_movements m USING(org_id,product_id)
  GROUP BY p.org_id,p.product_id,c.default_threshold)`;

export function getStock(q:Query,p:z.infer<typeof stock>) {
  return paged(q,levels+` SELECT product_id,sku,name,unit,on_hand,threshold,on_hand<=threshold AS low
    FROM levels WHERE ($1::text IS NULL OR sku=$1) AND (NOT $2 OR on_hand<=threshold)
    ORDER BY low DESC,sku`,[p.sku,p.lowOnly],p);
}
export function offers(q:Query,p:z.infer<typeof reorder>) {
  return paged(q,levels+` SELECT l.product_id,l.sku,l.name,l.unit,l.on_hand,l.threshold,
    sp.cost_minor,c.currency FROM levels l JOIN inventory.supplier_products sp USING(org_id,product_id)
    JOIN inventory.company_settings c USING(org_id) WHERE sp.supplier_id=$1 ORDER BY l.sku`,[p.supplierId],p);
}
export async function kpis(q:Query) {
  const [row] = await q(levels+` SELECT c.currency,
    (SELECT count(*)::int FROM levels) AS products,
    (SELECT count(*)::int FROM levels WHERE on_hand<=threshold) AS low_stock,
    (SELECT count(*)::int FROM inventory.purchase_orders WHERE status='open') AS open_orders,
    (SELECT coalesce(sum(quantity::bigint*cost_minor),0)::text FROM inventory.purchase_order_lines
       JOIN inventory.purchase_orders USING(org_id,order_id) WHERE status='open') AS pending_minor
    FROM inventory.company_settings c`);
  if (!row) throw new InventoryError('Company settings missing. Ask your manager to complete setup.');
  return row;
}

const headers = `SELECT o.order_id,o.status,o.created_at,s.name AS supplier,o.supplier_id,c.currency,
  (SELECT sum(l.quantity::bigint*l.cost_minor)::text FROM inventory.purchase_order_lines l
    WHERE l.org_id=o.org_id AND l.order_id=o.order_id) AS total_minor`;
const fromOrders = ` FROM inventory.purchase_orders o JOIN inventory.suppliers s USING(org_id,supplier_id)
  JOIN inventory.company_settings c USING(org_id)`;
export function listOrders(q:Query,p:z.infer<typeof orders>) {
  return paged(q,headers+fromOrders+' WHERE ($1::text IS NULL OR o.status=$1) ORDER BY o.created_at DESC,o.order_id',[p.status],p);
}
export async function card(q:Query,orderId:string) {
  const [row] = await q(headers+',o.notes AS untrusted_notes'+fromOrders+' WHERE o.order_id=$1',[orderId]);
  if (!row) throw new InventoryError('Order unavailable. Use list_purchase_orders to choose an order.');
  const lines = await q(`SELECT product_id,sku,name,quantity,cost_minor FROM inventory.purchase_order_lines
    JOIN inventory.products USING(org_id,product_id) WHERE order_id=$1 ORDER BY sku`,[orderId]);
  return {...row,lines};
}

type Purchase = z.infer<typeof purchase>;
export async function quote(q:Query,p:Purchase) {
  const rows = await q(`SELECT product_id,cost_minor,currency FROM inventory.supplier_products
    JOIN inventory.company_settings USING(org_id) WHERE supplier_id=$1 AND product_id=ANY($2::text[])`,
    [p.supplierId,p.lines.map(l=>l.productId)]);
  if (!p.lines.every(l=>rows.some(r=>r.product_id===l.productId && r.cost_minor===l.costMinor))) {
    throw new InventoryError('Supplier, product or price changed. Use show_reorder for current offers.');
  }
  return {currency:rows[0].currency,totalMinor:p.lines.reduce((n,l)=>n+BigInt(l.quantity)*BigInt(l.costMinor),0n).toString()};
}
export async function createOrder(q:Query,p:Purchase) {
  const {orgId,userId} = tenant();
  const hash = await digest([userId,p.supplierId,p.lines,p.notes]);
  const [prior] = await q('SELECT order_id,request_hash FROM inventory.purchase_orders WHERE submission_key=$1',[p.operationKey]);
  if (prior) {
    if (prior.request_hash!==hash) throw new InventoryError('Operation key already used. Review orders before starting a new request.');
    return card(q,String(prior.order_id));
  }
  await quote(q,p);
  const [created] = await q(`INSERT INTO inventory.purchase_orders
    (org_id,supplier_id,created_by,submission_key,request_hash,notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING order_id`,
    [orgId,p.supplierId,userId,p.operationKey,hash,p.notes]);
  await q(`INSERT INTO inventory.purchase_order_lines(org_id,order_id,product_id,quantity,cost_minor)
    SELECT $1,$2,x."productId",x.quantity,x."costMinor" FROM jsonb_to_recordset($3::jsonb)
    AS x("productId" text, quantity int, "costMinor" int)`,[orgId,created.order_id,JSON.stringify(p.lines)]);
  return card(q,String(created.order_id));
}

export async function closeOrder(q:Query,orderId:string,status:'cancelled'|'received') {
  // Conditional UPDATE locks the open row. A competing receipt cannot post a second set of movements.
  const [changed] = await q(`UPDATE inventory.purchase_orders SET status=$2,closed_at=now(),closed_by=$3
    WHERE order_id=$1 AND status='open' RETURNING order_id`,[orderId,status,tenant().userId]);
  if (changed && status==='received') {
    await q(`INSERT INTO inventory.stock_movements(org_id,product_id,delta,reason,actor,retry_key,order_id)
      SELECT org_id,product_id,quantity,'Delivery',$2,'receipt:'||order_id||':'||product_id,order_id
      FROM inventory.purchase_order_lines WHERE order_id=$1`,[orderId,tenant().userId]);
  }
  const result:Record<string,unknown> = await card(q,orderId);
  if (result.status!==status) throw new InventoryError('Order already closed. Review its status before continuing.');
  return result;
}
export async function adjust(q:Query,p:z.infer<typeof adjustment>) {
  const {orgId,userId}=tenant();
  await q(`INSERT INTO inventory.stock_movements(org_id,product_id,delta,reason,actor,retry_key)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (org_id,retry_key) DO NOTHING`,
    [orgId,p.productId,p.delta,p.reason,userId,p.operationKey]);
  const [row]=await q(`SELECT movement_id,product_id,sku,name,delta,
    (SELECT sum(delta)::float8 FROM inventory.stock_movements WHERE product_id=$2) AS on_hand
    FROM inventory.stock_movements JOIN inventory.products USING(org_id,product_id)
    WHERE retry_key=$1 AND product_id=$2 AND delta=$3 AND reason=$4 AND actor=$5`,
    [p.operationKey,p.productId,p.delta,p.reason,userId]);
  if (!row) throw new InventoryError('Operation key already used for another adjustment. Review stock.');
  return row;
}
