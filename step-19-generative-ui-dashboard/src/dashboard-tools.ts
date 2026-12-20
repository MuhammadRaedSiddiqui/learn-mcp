import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { tenant } from './tenant';
import { forTenant } from './postgres';
import { questionSql } from './sales-queries';
import { userState } from './user-state';
import { layout, screen, type Panel, type Row } from './dashboard-schema';
import { widgetUris } from './widgets';

const read = {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const ui = {ui:{resourceUri:widgetUris.dashboard}};
const failure = (text:string) => ({isError:true as const,content:[{type:'text' as const,text}]});
const selection = layout.optional().describe(
  'Choose ordered components: kpi for headline totals, chart for trends, table for exact rows, report for interpretation, form for dates. Never send data or markup.');
const dates = {from:z.iso.date(),to:z.iso.date(),widgets:selection};
const range = z.strictObject(dates);
const products = z.strictObject({...dates,metric:z.enum(['units','revenue']),limit:z.number().int().min(1).max(25).default(5)});
type Range = z.infer<typeof range>;

function compose(source:string, request:string[]|undefined, defaults:string[], title:string, rows:Row[], totals:Row[], note:string) {
  const types = layout.safeParse(request ?? defaults);
  if (!types.success || (types.data.includes('kpi') && !totals.length))
    return failure('Unsupported layout. Use the suggested components or ask for a text summary.');
  const panels:Panel[] = types.data.map(type=>({
    type,title,rows:type==='form'?[]:type==='kpi'?totals:rows,
    ...(type===types.data.find(t=>t!=='form')?{note}:{}),
  }));
  return result(source,panels, title+' — '+note+' '+(totals.length?totals:rows).map(r=>r.label+' '+r.value).join(', '));
}
function result(source:string,panels:Panel[], text:string) {
  return { structuredContent:screen.parse({source,panels}),content:[{type:'text' as const,text}] };
}
async function guarded(action:()=>Promise<ReturnType<typeof result>|ReturnType<typeof failure>>) {
  try { return await action(); }
  catch { return failure('Dashboard unavailable. Check the dates and retry.'); }
}

// Only grouped values cross the database boundary. Money remains decimal text.
const trend = `WITH lines AS (
  SELECT o.ordered_on, o.order_id, i.quantity*i.unit_price AS amount
  FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
  WHERE o.org_id=$1 AND o.ordered_on BETWEEN $2::date AND $3::date)
  SELECT to_char(ordered_on,'YYYY-MM') AS label, round(sum(amount),2)::text AS value,
    count(DISTINCT order_id)::text AS orders FROM lines
  GROUP BY GROUPING SETS ((to_char(ordered_on,'YYYY-MM')),()) ORDER BY 1 NULLS LAST`;
const compare = `WITH period AS (SELECT $2::date AS start_date, $3::date AS end_date),
  bounds AS (SELECT *, CASE WHEN extract(day FROM start_date)=1 AND
    end_date=(start_date+interval '1 month - 1 day')::date
    THEN (start_date-interval '1 month')::date ELSE start_date-(end_date-start_date+1) END AS prior FROM period),
  sums AS (SELECT prior,start_date,end_date,
    coalesce(sum(i.quantity*i.unit_price) FILTER (WHERE o.ordered_on < start_date),0) AS prev,
    coalesce(sum(i.quantity*i.unit_price) FILTER (WHERE o.ordered_on >= start_date),0) AS curr
    FROM bounds LEFT JOIN sales.orders o ON o.org_id=$1 AND o.ordered_on BETWEEN prior AND end_date
    LEFT JOIN sales.order_items i ON i.org_id=o.org_id AND i.order_id=o.order_id
    GROUP BY prior,start_date,end_date)
  SELECT prior::text AS first,(start_date-1)::text AS last,round(prev,2)::text AS previous,
    round(curr,2)::text AS current,round(curr-prev,2)::text AS change FROM sums`;
const forecast = `WITH monthly AS (
  SELECT date_trunc('month',o.ordered_on) AS month,sum(i.quantity*i.unit_price) AS amount
  FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
  WHERE o.org_id=$1 AND o.ordered_on BETWEEN $2::date-interval '3 months' AND $3::date GROUP BY 1)
  SELECT CASE WHEN count(*) FILTER (WHERE month<$2::date)=3 THEN
    round(sum(amount) FILTER (WHERE month<$2::date),2)::text END AS estimate,
    round(coalesce(sum(amount) FILTER (WHERE month>=$2::date),0),2)::text AS actual FROM monthly`;

const descriptions = {
  get_sales_overview:'Review a month or quarter. KPI revenue and order count plus monthly chart. Add report for a review.',
  compare_sales_periods:'Compare revenue to the prior calendar month for a full month, otherwise the preceding equal number of days. KPI change and chart.',
  get_sales_forecast:'Reconstruct a completed calendar quarter forecast estimate using only the prior three months. KPI, actual versus estimate chart and report.',
} as const;

function analytics(name:keyof typeof descriptions,{from,to,widgets}:Range) {
  const first = new Date(from), end = new Date(to);
  if (first>end || +end-+first>366*86400000) return Promise.resolve(failure('Choose an ordered range of at most one year.'));
  const quarterEnd = new Date(first);
  quarterEnd.setUTCMonth(first.getUTCMonth()+3,0);
  if (name==='get_sales_forecast' && (first.getUTCDate()!==1 || first.getUTCMonth()%3!==0 ||
      +quarterEnd!==+end || to>=new Date().toISOString().slice(0,10)))
    return Promise.resolve(failure('Select a completed calendar quarter, including its first and last days.'));
  const period = from+' – '+to;
  return forTenant(tenant(),async(db,org)=>{
    const args=[org,from,to];
    if(name==='get_sales_forecast'){
      const {rows:[r]}=await db.query(forecast,args);
      const rows=[{label:'Actual',value:r.actual}];
      if(r.estimate!==null) rows.unshift({label:'Estimate',value:r.estimate});
      return compose(name,widgets,['kpi','chart','report'],'Reconstructed estimate · '+period,rows,rows,
        r.estimate===null?'insufficient history — need sales in all three preceding months.':
        'Estimate in sale currency = preceding three-month average × 3. No archived forecast.');
    }
    if(name==='compare_sales_periods'){
      const {rows:[r]}=await db.query(compare,args);
      return compose(name,widgets,['kpi','chart'],'Revenue · '+period,
        [{label:r.first+' – '+r.last,value:r.previous},{label:period,value:r.current}],
        [{label:'Change',value:r.change}],'Change in sale currency versus '+r.first+' – '+r.last+'.');
    }
    const {rows}=await db.query(trend,args);
    const total=rows.pop()!;
    return compose(name,widgets,['kpi','chart'],'Sales · '+period,rows.map(({label,value})=>({label,value})),
      [{label:'Revenue',value:total.value??'0.00'},{label:'Orders',value:total.orders}],
      rows.length?'Monthly revenue in sale currency. Only months with orders are shown.':'No sales recorded.');
  });
}
export function registerDashboard(server:McpServer) {
  for(const name of Object.keys(descriptions) as (keyof typeof descriptions)[]) {
    registerAppTool(server,name,{description:descriptions[name],inputSchema:range,outputSchema:screen,annotations:read,_meta:ui},
      input=>guarded(()=>analytics(name,input)));
  }
  registerAppTool(server,'get_product_performance',{
    description:'Rank products by units sold or revenue for inclusive dates. Use chart for comparison and table for exact ranks.',
    inputSchema:products,outputSchema:screen,annotations:read,_meta:ui,
  },({from,to,widgets,metric,limit})=>guarded(()=>forTenant(tenant(),async(db,org)=>{
    if(from>to)return failure('Choose a start date on or before the end date.');
    const {rows}=await db.query<Row>(questionSql(metric==='units'?'top_products':'product_revenue','normalized'),[org,from,to,limit]);
    return compose('get_product_performance',widgets,['chart','table'],'Product '+metric+' · '+from+' – '+to,rows,[],
      'Top '+limit+' by '+(metric==='units'?'units sold.':'revenue in sale currency.'));
  })));
  registerAppTool(server,'list_my_imports',{
    description:'Show my pending order imports together with my current draft. Read-only report and draft table.',
    inputSchema:z.strictObject({}),outputSchema:screen,annotations:read,_meta:ui,
  },()=>guarded(async()=>{
    const ctx=tenant();
    const rows=await forTenant(ctx,async(db,org)=>(await db.query<Row>(`
      SELECT j.import_id::text AS label, count(*)::text || ' pending' AS value
      FROM sales.imports j JOIN sales.import_rows r USING(org_id,import_id)
      WHERE j.org_id=$1 AND j.user_id=$2 AND j.state='running' AND r.state='pending'
      GROUP BY j.import_id,j.created_at ORDER BY j.created_at DESC LIMIT 20`,[org,ctx.userId])).rows);
    const draft=await userState().view();
    return result('list_my_imports',[{type:'report',title:'Pending imports · latest 20',rows},
      {type:'table',title:'My draft',rows:draft?.items.map(i=>({label:'Product '+i.productId,value:String(i.quantity)}))??[]}],
      rows.length+' pending imports shown. Draft lines '+(draft?.items.length??0)+'.');
  }));
}
