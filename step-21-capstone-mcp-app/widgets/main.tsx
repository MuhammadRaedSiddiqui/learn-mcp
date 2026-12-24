import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { App,applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { Dashboard, Order, Reorder, Stock } from './views';

declare const WIDGET_NAME: 'stock'|'order'|'kpis'|'reorder';
const app = new App({name:'Stockroom Inventory',version:'1.0.0'},{},{autoResize:true});
function Widget() {
  const [data,setData]=useState<unknown>();
  const [message,setMessage]=useState('Loading inventory…');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    function theme(context:ReturnType<App['getHostContext']>){
      document.documentElement.classList.toggle('dark',context?.theme==='dark');
      if(context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
    }
    app.onhostcontextchanged=theme;
    app.ontoolresult=result=>{
      setRevision(n=>n+1);
      setData(result.isError?undefined:result.structuredContent);
      setMessage(result.isError?'Review the request in chat.':'No inventory returned.');
    };
    app.connect().then(()=>theme(app.getHostContext())).catch(()=>setMessage('Open this screen in an MCP Apps host.'));
  },[]);
  if (!data) return <p role="status">{message}</p>;
  const View = {stock:Stock,order:Order,reorder:Reorder,kpis:Dashboard}[WIDGET_NAME];
  return <main><header><span aria-hidden="true">▦</span> STOCKROOM <small>Inventory</small></header>
    <View key={revision} data={data} call={(name,args)=>app.callServerTool({name,arguments:args})}/></main>;
}
createRoot(document.getElementById('root')!).render(<Widget/>);
