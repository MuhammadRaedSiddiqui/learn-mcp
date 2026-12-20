import {ConfirmAction} from './confirmation';
import { Chart, Form, Table } from './library';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import { OrderRecords } from './order-records';

declare const WIDGET_NAME: 'OrdersTable' | 'SalesChart' | 'OrderForm' | 'TaskStatus';
type Result = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };
export interface Bridge {
  ontoolresult?: (result: Result) => void;
  onhostcontextchanged?: (context: NonNullable<ReturnType<App['getHostContext']>>) => void;
  getHostContext(): ReturnType<App['getHostContext']>;
  updateModelContext?: App["updateModelContext"];
  connect(): Promise<void>;
  callServerTool(input: { name: string; arguments: Record<string, unknown> }): Promise<Result>;
}
const ordersSchema = z.object({ orders: z.array(z.object({ orderId: z.number(), orderedOn: z.string(), customerId: z.number(), customer: z.string() })).max(25), nextCursor: z.string().nullable() });
const salesSchema = z.object({ groupBy: z.enum(['month','product','customer']), rows: z.array(z.object({ label: z.string(), value: z.string().nullable() })).max(25) });
const catalogEntry = z.object({ id: z.number(), name: z.string() });
const formSchema = z.object({ customers: z.array(catalogEntry).max(25), products: z.array(catalogEntry).max(25) });
type Catalog = z.infer<typeof formSchema>;
const confirmationSchema = z.object({ confirmationRequired:z.literal(true), message:z.string().max(2000), requiredText:z.string().max(120), confirmationToken:z.string().max(4096) });
function pendingConfirmation(result: Result) {
  try { return confirmationSchema.parse(JSON.parse(result.content?.find(item => item.type === 'text')?.text ?? '')); }
  catch { return undefined; }
}

// TaskStatus normalizes two shapes: the generate_sales_report handle
// ({taskId, status, statusMessage}) and the get_report_status refresh result
// ({status, currentStep, summary?, reason?}). The run ID is the task ID.
const taskHandleSchema = z.object({ taskId: z.string(), statusMessage: z.string().optional() });
const taskSummarySchema = z.object({ year: z.number(), months: z.number().optional(), orders: z.number(), revenue: z.string(), products: z.number(), customers: z.number() });
const taskRefreshSchema = z.object({ status: z.string(), currentStep: z.string(), summary: taskSummarySchema.optional(), reason: z.string().optional() });
type TaskView = { waiting?:boolean; runId: string; phase: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled'; message: string; summary?: z.infer<typeof taskSummarySchema> };
function toTaskView(runId: string, shape: unknown): TaskView | undefined {
  const run = z.object({runId:z.uuid(),status:z.string().optional(),warning:z.string().optional()}).safeParse(shape);
  if(run.success){
    runId=run.data.runId;
    if(!run.data.status)return {runId,phase:'working',message:run.data.warning??'Report starting.'};
  }
  const handle = taskHandleSchema.safeParse(shape);
  if (handle.success) return { runId: handle.data.taskId, phase: 'working', message: handle.data.statusMessage ?? 'Report starting.' };
  const refreshed = taskRefreshSchema.safeParse(shape);
  if (!refreshed.success) return undefined;
  const { status, currentStep, summary, reason } = refreshed.data;
  if (status === 'done' && summary) return { runId, phase: 'completed', message: `Report for ${summary.year} is ready.`, summary };
  if (status === 'waiting') return { waiting:true,runId, phase: 'working', message: 'Waiting for a company admin to approve the report.' };
  if (currentStep === 'size-confirm') return { runId, phase: 'input_required', message: 'This report needs a size confirmation. Answer it in chat.' };
  if (status === 'cancelled') return { runId, phase: 'cancelled', message: reason ?? 'The task was cancelled.' };
  if (status === 'expired' || status === 'refused' || status === 'failed') return { runId, phase: 'failed', message: reason ?? 'The report could not finish.' };
  return { runId, phase: 'working', message: `Report step ${currentStep} in progress.` };
}

function OrderForm({ bridge, catalog, receive }: { bridge: Bridge; catalog: Catalog; receive: (r: Result) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [lines, setLines] = useState([{ productId: '', quantity: '1' }]);
  const [pending, setPending] = useState<(z.infer<typeof confirmationSchema> & { arguments:Record<string,unknown> })>();
  const [typed, setTyped] = useState('');
  function accept(result:Result, args:Record<string,unknown>) {
    const confirmation = pendingConfirmation(result);
    if (confirmation) { setPending({ ...confirmation, arguments:args }); setTyped(''); return; }
    setPending(undefined);
    if (result.isError) setError(result.content?.find(c => c.type === 'text')?.text ?? 'Order could not be confirmed. Check recent orders before retrying.');
    else { setSuccess(`Created order ${z.object({ orderId:z.number() }).parse(result.structuredContent).orderId}.`); receive(result); void context(bridge,{createdOrder:result.structuredContent}); }
  }
  return <form onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('');
    const values = new FormData(event.currentTarget);
    try {
      const args = {
        customerId: Number(values.get('customerId')), orderedOn: String(values.get('orderedOn')),
        items: lines.map(line => ({ productId: Number(line.productId), quantity: Number(line.quantity) })),
      };
      accept(await bridge.callServerTool({ name:'create_order', arguments:args }), args);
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
    <button type="submit" disabled={busy || !!pending}>{busy ? 'Creating order…' : 'Create order'}</button>
    {pending && <fieldset><legend>Confirm order</legend><p>{pending.message}</p>
      <label htmlFor="confirm-order">Type {pending.requiredText}</label><input id="confirm-order" value={typed} maxLength={120} onChange={event => setTyped(event.target.value)} />
      <button type="button" disabled={busy || typed !== pending.requiredText} onClick={async () => {
        setBusy(true); setError('');
        try { accept(await bridge.callServerTool({ name:'create_order', arguments:{...pending.arguments,confirmationToken:pending.confirmationToken,confirmationText:typed} }), pending.arguments); }
        catch { setError('Order confirmation could not be completed. Check recent orders before retrying.'); }
        finally { setBusy(false); }
      }}>Confirm creation</button>{' '}<button type="button" disabled={busy} onClick={() => setPending(undefined)}>Cancel</button>
    </fieldset>}
    {busy && <p role="status">Saving through the host…</p>}{error && <p role="alert">{error}</p>}{success && <p role="status">{success}</p>}
  </form>;
}

async function context(bridge:Bridge,data:unknown){
  await bridge.updateModelContext?.({content:[{type:'text',text:JSON.stringify(data)}]}).catch(()=>undefined);
}

export function Widget({ bridge, name }: { bridge: Bridge; name: typeof WIDGET_NAME }) {
  const [data, setData] = useState<Record<string, unknown>>();
  const [task, setTask] = useState<TaskView>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [receipt, setReceipt] = useState<number>();
  const [args, setArgs] = useState<Record<string, unknown>>({});
  function receive(result: Result) {
    setLoading(false);
    if (result.isError) {
      const pending = pendingConfirmation(result);
      setError(pending ? `${pending.message} Type ${pending.requiredText} in chat to confirm, or cancel.` : result.content?.find(c => c.type === 'text')?.text ?? 'Data is unavailable. Please try again.'); return;
    }
    try {
      if (name === 'TaskStatus') {
        const previous = task?.runId ?? '';
        const view = toTaskView(previous, result.structuredContent);
        if (!view) throw new Error('unexpected shape');
        setTask(view); setError(''); return;
      }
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
      if(context?.theme){document.documentElement.classList.toggle('dark',context.theme==='dark');document.documentElement.classList.toggle('light',context.theme==='light');}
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
  async function browse(input:Record<string,unknown>){
    setLoading(true);
    try {
      const result=await bridge.callServerTool({name:'list_orders',arguments:input});
      receive(result);
      if(!result.isError){
        setArgs(input);
        await context(bridge,{ordersFilter:input,visibleOrders:ordersSchema.parse(result.structuredContent).orders.map(o=>o.orderId)});
      }
    }catch{setLoading(false);setError('Unable to refresh orders. Try again.');}
  }
  return <main aria-busy={loading}>
    <div className="eyebrow">STOCKROOM / YOUR COMPANY</div>
    <h1>{name === 'OrdersTable' ? 'Recent orders' : name === 'SalesChart' ? 'Sales summary' : name === 'TaskStatus' ? 'Report task' : 'Add an order'}</h1>
    {loading && <p className="state" role="status">Loading {name === 'OrderForm' ? 'company catalog' : name === 'TaskStatus' ? 'task status' : 'company data'}…</p>}
    {error && <p className="state" role="alert">{error}</p>}
    {!catalog && receipt && <p className="state" role="status">Created order {receipt}. Ask to add an order to open a new form.</p>}
    {!loading && !error && orders && <>
      <Form label="Apply customer filter" submit={form=>{
        const {customerId,cursor,...filters}=args;
        const id=form.get('customer');
        void browse(id?{...filters,customerId:Number(id)}:filters);
      }}><label>Customer ID · blank for all<input type="number" min="1" name="customer" defaultValue={String(args.customerId??'')}/></label></Form>
      {orders.orders.length === 0 ? <p className="state">No orders match these filters.</p> : <div className="scroll"><table><caption>{orders.orders.length} orders on this page</caption><thead><tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Customer</th></tr></thead><OrderRecords orders={orders.orders} /></table></div>}
      {orders.nextCursor && <button onClick={()=>browse({...args,cursor:orders.nextCursor})}>Next page</button>}
    </>}
    {!loading && !error && sales && <>
      <p className="muted">Revenue by {sales.groupBy} · sale currency</p>
      {sales.rows.length===0?<p className="state">No sales in this period.</p>:<>
        <Chart panel={{type:'chart',title:'Sales totals',rows:sales.rows.map(r=>({...r,value:r.value??'0'}))}}/>
        {sales.groupBy==='customer'&&<Table panel={{type:'table',title:'Customers',rows:sales.rows.map(r=>({...r,value:r.value??'—'}))}}/>}
      </>}
    </>}
    {!loading && !error && catalog && (catalog.customers.length && catalog.products.length ? <OrderForm bridge={bridge} catalog={catalog} receive={receive} /> : <p className="state">No customers or products are available. Add company catalog data before creating an order.</p>)}
    {!loading && !error && name === 'TaskStatus' && task && <>
      <p className="muted">Task {task.runId}</p>
      <p role="status"><strong>{task.phase === 'working' ? 'Working' : task.phase === 'input_required' ? 'Input needed' : task.phase === 'completed' ? 'Completed' : task.phase === 'cancelled' ? 'Cancelled' : 'Failed'}</strong></p>
      {task.phase === 'completed'
        ? <div className="bar-track" aria-hidden="true"><div className="bar" style={{ width: '100%' }} /></div>
        : task.phase === 'working' || task.phase === 'input_required'
          ? <p className="state" aria-label="progress">In progress…</p>
          : null}
      <p>{task.message}</p>
      {task.waiting&&<ConfirmAction key={task.runId} name="approve_report" input={{runId:task.runId}} bridge={bridge} done={()=>{
        setTask({...task,waiting:false,message:'Approval sent. Refresh for publication status.'});
        void context(bridge,{runId:task.runId,approvalSent:true});
      }}/>} 
      {task.summary && <div className="scroll"><table><caption>Report summary</caption><tbody>
        <tr><th scope="row">Year</th><td>{task.summary.year}{task.summary.months ? ` (${task.summary.months} months)` : ''}</td></tr>
        <tr><th scope="row">Orders</th><td>{task.summary.orders}</td></tr>
        <tr><th scope="row">Revenue</th><td>{task.summary.revenue}</td></tr>
        <tr><th scope="row">Products</th><td>{task.summary.products}</td></tr>
        <tr><th scope="row">Customers</th><td>{task.summary.customers}</td></tr>
      </tbody></table></div>}
      {(task.phase === 'working' || task.phase === 'input_required') && <button onClick={async () => { setLoading(true); try { const result=await bridge.callServerTool({ name: 'get_report_status', arguments: { runId: task.runId } }); receive(result); if(!result.isError)await context(bridge,{runId:task.runId,report:result.structuredContent}); } catch { setLoading(false); setError('Status refresh failed. Reopen the widget and try again.'); } }}>Refresh status</button>}
    </>}
    <footer>Only your signed-in company's data. Access is checked on every tool call.</footer>
  </main>;
}

if (typeof WIDGET_NAME !== 'undefined') {
  const app = new App({ name: WIDGET_NAME, version:'1.0.0' }, {}, { autoResize:true });
  createRoot(document.getElementById('root')!).render(<Widget bridge={app as Bridge} name={WIDGET_NAME} />);
}
