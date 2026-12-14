import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('check-threshold-readonly.mjs');
// Read-only investigation of the learner's order 704; no seed, DDL or data writes.
// Credentials are consumed solely by the existing guarded database loader and never printed.
import {d1Json} from './cloudflare.mjs';
import {tenantDatabases,connectorUrl,withClient,withErrorReporting} from './database.mjs';

await withErrorReporting(async()=>{
  const companies=d1Json("SELECT t.org_id,t.tier,t.database_binding FROM tenants t JOIN organization o ON o.id=t.org_id WHERE o.slug='stockroom-shared'", '--remote');
  if(companies.length!==1||companies[0].tier!=='shared'||companies[0].database_binding!=='HYPERDRIVE')throw new Error('Expected one Stockroom Shared tenant on the shared route.');
  const org=companies[0].org_id,urls=tenantDatabases();
  await withClient(connectorUrl(urls.shared),async db=>{
    await db.query('BEGIN READ ONLY');
    try {
      await db.query("SELECT set_config('app.tenant_id',$1,true)",[org]);
      const {rows:[order]}=await db.query(`SELECT o.order_id,to_char(o.ordered_on,'YYYY-MM-DD') AS ordered_on,
        round(sum(i.quantity*i.unit_price)*100)::text AS total_minor
        FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
        WHERE o.org_id=$1 AND o.order_id=704 GROUP BY o.order_id,o.ordered_on`,[org]);
      const {rows:[totals]}=await db.query(`SELECT
        round(coalesce(sum(i.quantity*i.unit_price) FILTER(WHERE o.order_id<704),0)*100)::text AS before_704_minor,
        round(coalesce(sum(i.quantity*i.unit_price) FILTER(WHERE o.order_id<=704),0)*100)::text AS through_704_minor,
        round(coalesce(sum(i.quantity*i.unit_price),0)*100)::text AS current_december_minor
        FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
        WHERE o.org_id=$1 AND o.ordered_on>='2026-12-01' AND o.ordered_on<'2027-01-01'`,[org]);
      const {rows:settings}=await db.query('SELECT threshold_minor::text FROM sales.event_settings WHERE org_id=$1',[org]);
      const {rows:markers}=await db.query(`SELECT m.month,m.event_id,e.name,e.occurred_at,e.data
        FROM sales.event_threshold_months m LEFT JOIN sales.event_outbox e USING(org_id,event_id)
        WHERE m.org_id=$1 AND m.month IN ('2026-12','2027-01') ORDER BY m.month`,[org]);
      const {rows:events}=await db.query(`SELECT event_id,name,occurred_at,data,published_at FROM sales.event_outbox
        WHERE org_id=$1 AND (name='sales.threshold_reached' AND data->>'month'='2026-12'
          OR name='order.created' AND data->>'orderId'='704') ORDER BY position`,[org]);
      const {rows:[january]}=await db.query(`SELECT count(DISTINCT o.order_id)::integer AS order_count,
        round(coalesce(sum(i.quantity*i.unit_price),0)*100)::text AS total_minor
        FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
        WHERE o.org_id=$1 AND o.ordered_on>='2027-01-01' AND o.ordered_on<'2027-02-01'`,[org]);
      const {rows:catalog}=await db.query('SELECT product_id,round(catalog_price*100)::text AS unit_price_minor FROM sales.products WHERE org_id=$1 AND product_id=701',[org]);
      // Exclude customerName and internal user/request routing fields from diagnostics.
      const safeEvent=e=>({eventId:e.event_id,name:e.name,month:e.month??e.data?.month??null,
        orderId:e.data?.orderId??null,totalMinor:e.data?.totalMinor??null,thresholdMinor:e.data?.thresholdMinor??null,
        occurredAt:e.occurred_at,publishedAt:e.published_at??null});
      console.log(JSON.stringify({company:'Stockroom Shared',order704:order??null,decemberTotals:totals,
        currentThresholdMinor:settings[0]?.threshold_minor??'100000 (default)',markers:markers.map(safeEvent),
        matchingEvents:events.map(safeEvent),january2027:january,product701:catalog[0]??null},null,2));
      await db.query('COMMIT');
    }catch(error){await db.query('ROLLBACK');throw error;}
  });
});
