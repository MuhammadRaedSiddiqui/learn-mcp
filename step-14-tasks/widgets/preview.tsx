import React from 'react';
import { createRoot } from 'react-dom/client';
import { Widget, type Bridge } from './main';

const params = new URLSearchParams(location.search);
const name = (params.get('widget') ?? 'OrdersTable') as 'OrdersTable' | 'SalesChart' | 'OrderForm' | 'TaskStatus';
const state = params.get('state') ?? 'ready';
const samples = {
  OrdersTable: { orders: state === 'empty' ? [] : [
    { orderId:101, orderedOn:'2026-12-01', customerId:1, customer:'Sample Garden Supply' },
    { orderId:102, orderedOn:'2026-12-02', customerId:2, customer:'Sample <img src=x onerror=alert(1)>' },
  ], nextCursor:null },
  SalesChart: { groupBy:'month', rows: state === 'empty' ? [] : [
    {label:'2026-10',value:'1250.00'}, {label:'2026-11',value:'1880.00'}, {label:'2026-12',value:'2390.00'},
  ] },
  OrderForm: { customers:state === 'empty' ? [] : [{id:1,name:'Sample Garden Supply'}], products:state === 'empty' ? [] : [{id:1,name:'Sample planter'}] },
  TaskStatus: { taskId:'00000000-0000-4000-8000-000000000000', status:'working', pollIntervalMs:2000, statusMessage:'Report step read-page-1 in progress.' },
};
const bridge: Bridge = {
  getHostContext: () => ({theme:params.get('theme') === 'dark' ? 'dark' : 'light'}),
  async connect() {
    if (state === 'loading') return;
    this.ontoolresult?.(state === 'error'
      ? {isError:true,content:[{type:'text',text:'Sample error: company data is temporarily unavailable.'}]}
      : {structuredContent:samples[name]});
  },
  async callServerTool(input) {
    if (input.name !== 'create_order') throw new Error('Unexpected sample tool');
    if (input.arguments.customerId !== 1) return { isError:true, content:[{type:'text',text:'Sample customer not found.'}] };
    return {structuredContent:{orderId:103,orderedOn:'2026-12-09',lineCount:1},content:[{type:'text',text:'Created sample order 103.'}]};
  },
};
createRoot(document.getElementById('root')!).render(<Widget name={name} bridge={bridge} />);
