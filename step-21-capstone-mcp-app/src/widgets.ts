import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppResource,RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import stock from '../dist/widgets/stock.html';
import reorder from '../dist/widgets/reorder.html';
import order from '../dist/widgets/order.html';
import kpis from '../dist/widgets/kpis.html';

const views = {
  stock:[stock,'Stock table with SKU, available units, threshold and low-stock status.'],
  reorder:[reorder,'Reorder form for entering quantities at current supplier prices and reviewing a purchase.'],
  order:[order,'Purchase-order card showing the supplier, status, ordered items, notes and total.'],
  kpis:[kpis,'Inventory KPI dashboard for product count, shortages, open orders and pending spend.'],
} as const;
export const screen = (name:keyof typeof views) => ({ui:{resourceUri:'ui://stockroom/'+name+'.html'}});
export function registerWidgets(server:McpServer) {
  for (const name of Object.keys(views) as (keyof typeof views)[]) {
    const [text,description] = views[name];
    const uri=screen(name).ui.resourceUri;
    const ui={csp:{connectDomains:[],resourceDomains:[]},prefersBorder:true};
    registerAppResource(server,name,uri,{description,_meta:{ui}},async()=>({
      contents:[{uri,mimeType:RESOURCE_MIME_TYPE,text,_meta:{ui}}],
    }));
  }
}
