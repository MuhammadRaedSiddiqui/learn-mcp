import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

declare const WIDGET_NAME: 'OrdersTable' | 'SalesChart' | 'OrderForm';
type Result = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };
export interface Bridge {
  ontoolresult?: (result: Result) => void;
  onhostcontextchanged?: (context: NonNullable<ReturnType<App['getHostContext']>>) => void;
  getHostContext(): ReturnType<App['getHostContext']>;
  connect(): Promise<void>;
  callServerTool(input: { name: string; arguments: Record<string, unknown> }): Promise<Result>;
}
const ordersSchema = z.object({ orders: z.array(z.object({ orderId: z.number(), orderedOn: z.string(), customerId: z.number(), customer: z.string() })).max(25), nextCursor: z.string().nullable() });
const salesSchema = z.object({ groupBy: z.enum(['month','product','customer']), rows: z.array(z.object({ label: z.string(), value: z.string().nullable() })).max(25) });
const catalogEntry = z.object({ id: z.number(), name: z.string() });
const formSchema = z.object({ customers: z.array(catalogEntry).max(25), products: z.array(catalogEntry).max(25) });
type Catalog = z.infer<typeof formSchema>;

function OrderForm({ bridge, catalog, receive }: { bridge: Bridge; catalog: Catalog; receive: (r: Result) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [lines, setLines] = useState([{ productId: '', quantity: '1' }]);
  return <form onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('');
    const values = new FormData(event.currentTarget);
    try {
      const result = await bridge.callServerTool({ name: 'create_order', arguments: {
        customerId: Number(values.get('customerId')), orderedOn: String(values.get('orderedOn')),
        items: lines.map(line => ({ productId: Number(line.productId), quantity: Number(line.quantity) })),
      } });
      if (result.isError) { setError(result.content?.find(c => c.type === 'text')?.text ?? 'Order could not be confirmed. Check recent orders before retrying.'); }
      else { setSuccess(`Created order ${z.object({ orderId: z.number() }).parse(result.structuredContent).orderId}.`); receive(result); }
    } catch { setError('Order could not be confirmed. Check recent orders before retrying.'); }
    finally { setBusy(false); }
  }}>
    <p className="muted">Current catalog prices apply. Check the fields, then create the order.</p>
    <label htmlFor="customer">Customer ID</label><input id="customer" name="customerId" type="number" min="1" max="2147483647" required list="customers" />
    <datalist id="customers">{catalog.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</datalist>
    <small>Suggestions include up to 25 customers in your company. You can enter another known ID.</small>
    <label htmlFor="date">Order date</label><input id="date" name="orderedOn" type="date" required />
    <datalist id="products">{catalog.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</datalist>
    {lines.map((line, i) => <div className="line" key={i}>
      <div><label htmlFor={`product-${i}`}>Product ID {i + 1}</label><input id={`product-${i}`} list="products" type="number" min="1" max="2147483647" required value={line.productId} onChange={e => setLines(lines.map((l,j) => j === i ? {...l, productId:e.target.value} : l))} /></div>
      <div><label htmlFor={`quantity-${i}`}>Quantity {i + 1}</label><input id={`quantity-${i}`} type="number" min="1" max="10000" required value={line.quantity} onChange={e => setLines(lines.map((l,j) => j === i ? {...l, quantity:e.target.value} : l))} /></div>
      {lines.length > 1 && <button type="button" disabled={busy} aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_,j) => i !== j))}>Remove</button>}
    </div>)}
    <small>Use each product once. Suggestions include up to 25 company products.</small><br />
    <button type="button" disabled={busy || lines.length >= 25} onClick={() => setLines([...lines, { productId:'', quantity:'1' }])}>Add line</button>{' '}
    <button type="submit" disabled={busy}>{busy ? 'Creating order…' : 'Create order'}</button>
    {busy && <p role="status">Saving through the host…</p>}{error && <p role="alert">{error}</p>}{success && <p role="status">{success}</p>}
  </form>;
}

export function Widget({ bridge, name }: { bridge: Bridge; name: typeof WIDGET_NAME }) {
  const [data, setData] = useState<Record<string, unknown>>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [receipt, setReceipt] = useState<number>();
  const [args, setArgs] = useState<Record<string, unknown>>({});
  function receive(result: Result) {
    setLoading(false);
    if (result.isError) { setError(result.content?.find(c => c.type === 'text')?.text ?? 'Data is unavailable. Please try again.'); return; }
    try {
      const schema = name === 'OrdersTable' ? ordersSchema : name === 'SalesChart' ? salesSchema : formSchema;
      // A create_order callback returns a receipt; preserve the form catalog.
      if (name === 'OrderForm' && result.structuredContent?.orderId) {
        setReceipt(z.object({orderId:z.number()}).parse(result.structuredContent).orderId); setError(''); return;
      }
      setData(schema.parse(result.structuredContent)); setError('');
    } catch { setError('The server returned unexpected data. Please try again.'); }
  }
  useEffect(() => {
    function theme(context: ReturnType<Bridge['getHostContext']>) {
      if (context?.theme) document.documentElement.classList.toggle('dark', context.theme === 'dark');
      if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
    }
    bridge.ontoolresult = receive;
    bridge.onhostcontextchanged = theme;
    // Tool inputs retain the date/customer filters when the next page is requested.
    if (bridge instanceof App) bridge.ontoolinput = ({ arguments: input }) => setArgs(input ?? {});
    bridge.connect().then(() => theme(bridge.getHostContext())).catch(() => { setLoading(false); setError('Unable to connect to the host. Reopen the widget.'); });
  }, []);
  const orders = name === 'OrdersTable' && data ? ordersSchema.parse(data) : undefined;
  const sales = name === 'SalesChart' && data ? salesSchema.parse(data) : undefined;
  const catalog = name === 'OrderForm' && data ? formSchema.parse(data) : undefined;
  const max = Math.max(1, ...(sales?.rows.map(row => Number(row.value) || 0) ?? []));
  return <main aria-busy={loading}>
    <div className="eyebrow">STOCKROOM / YOUR COMPANY</div>
    <h1>{name === 'OrdersTable' ? 'Recent orders' : name === 'SalesChart' ? 'Sales summary' : 'Add an order'}</h1>
    {loading && <p className="state" role="status">Loading {name === 'OrderForm' ? 'company catalog' : 'company data'}…</p>}
    {error && <p className="state" role="alert">{error}</p>}
    {!catalog && receipt && <p className="state" role="status">Created order {receipt}. Ask to add an order to open a new form.</p>}
    {!loading && !error && orders && <>
      {orders.orders.length === 0 ? <p className="state">No orders match these filters.</p> : <div className="scroll"><table><caption>{orders.orders.length} orders on this page</caption><thead><tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Customer</th></tr></thead><tbody>{orders.orders.map(order => <tr key={order.orderId}><td>#{order.orderId}</td><td>{order.orderedOn}</td><td>{order.customer}</td></tr>)}</tbody></table></div>}
      {orders.nextCursor && <button onClick={async () => { setLoading(true); try { receive(await bridge.callServerTool({ name:'list_orders', arguments:{...args, cursor:orders.nextCursor} })); } catch { setLoading(false); setError('Unable to load the next page. Reopen the orders table.'); } }}>Next page</button>}
    </>}
    {!loading && !error && sales && <><p className="muted">Revenue by {sales.groupBy} · sale currency</p>{sales.rows.length === 0 ? <p className="state">No sales in this period.</p> : <div aria-label={`Revenue by ${sales.groupBy}`}>{sales.rows.map((row,i) => <div className="bar-row" key={i}><span>{row.label}</span><div className="bar-track" aria-hidden="true"><div className="bar" style={{width:`${Math.max(0,(Number(row.value)||0)/max*100)}%`}} /></div><strong>{row.value ?? '—'}</strong></div>)}</div>}</>}
    {!loading && !error && catalog && (catalog.customers.length && catalog.products.length ? <OrderForm bridge={bridge} catalog={catalog} receive={receive} /> : <p className="state">No customers or products are available. Add company catalog data before creating an order.</p>)}
    <footer>Only your signed-in company's data. Access is checked on every tool call.</footer>
  </main>;
}

if (typeof WIDGET_NAME !== 'undefined') {
  const app = new App({ name: WIDGET_NAME, version:'1.0.0' }, {}, { autoResize:true });
  createRoot(document.getElementById('root')!).render(<Widget bridge={app as Bridge} name={WIDGET_NAME} />);
}
