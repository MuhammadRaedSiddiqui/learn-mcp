import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

// This localhost-only host tests the exact production HTML using the standard
// Apps handshake and host-mediated callbacks. It never connects to a database.
const params = new URLSearchParams(location.search);
const name = params.get('widget') ?? 'OrderForm';
const state = params.get('state') ?? 'ready';
const frame = document.querySelector('iframe')!;
const bridge = new AppBridge(null, {name:'Stockroom local test host',version:'1.0.0'}, {serverTools:{}}, {
  hostContext:{theme:params.get('theme') === 'dark' ? 'dark':'light'},
});
bridge.oncalltool = async ({name,arguments:args}) => {
  if (name !== 'create_order') return {isError:true,content:[{type:'text',text:'Unsupported sample call.'}]};
  if (args?.customerId !== 1) return {isError:true,structuredContent:{error:'Customer not found.'},content:[{type:'text',text:'Sample customer not found.'}]};
  return {structuredContent:{orderId:103,orderedOn:'2026-12-09',lineCount:1},content:[{type:'text',text:'Created sample order 103.'}]};
};
bridge.oninitialized = async () => {
  await bridge.sendToolInput({arguments:{}});
  if (state === 'loading') return;
  const samples = {
    OrdersTable:{orders:state === 'empty' ? [] : [{orderId:101,orderedOn:'2026-12-01',customerId:1,customer:'Sample Garden Supply'}],nextCursor:null},
    SalesChart:{groupBy:'month',rows:state === 'empty' ? [] : [{label:'2026-10',value:'1250.00'},{label:'2026-11',value:'1880.00'},{label:'2026-12',value:'2390.00'}]},
    OrderForm:{customers:state === 'empty' ? [] : [{id:1,name:'Sample Garden Supply'}],products:state === 'empty' ? [] : [{id:1,name:'Sample planter'}]},
    TaskStatus:{taskId:'00000000-0000-4000-8000-000000000000',status:'working',pollIntervalMs:2000,statusMessage:'Report step read-page-1 in progress.'},
  };
  await bridge.sendToolResult(state === 'error' ? {isError:true,content:[{type:'text',text:'Sample host error.'}]} : {
    content:[{type:'text',text:'Fictional sample data.'}],structuredContent:samples[name as keyof typeof samples],
  });
};
await bridge.connect(new PostMessageTransport(frame.contentWindow!,frame.contentWindow!));
frame.src = `/bundle?widget=${encodeURIComponent(name)}`;
