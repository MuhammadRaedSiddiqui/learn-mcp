import { entitlement, jobVersion } from './billing';
import { observeOperation } from './observability';
import { env } from 'cloudflare:workers';
import type { Client } from 'pg';
import { forTenant } from './postgres';
import { resolveTenant, tenant, type TenantContext } from './tenant';
import { requireAuthority } from './authority';
import { APPROVAL_EVENT, MAX_PARTIAL_BYTES, PAGE_SIZE, ReportCancelled, ReportInputError, ReportRefused,
  monthsSchema, statusResult, yearSchema, type Cursor, type PartialTotals, type ReportParams, type ReportStatus } from './report-schema';

type Run = { billing_version:number; user_id: string; year: number; months: number; status: ReportStatus; current_step: string;
  reason: string | null; approver_user_id: string | null };
const terminal = ['done','expired','refused','failed','cancelled'];

// Routing may be read after a member leaves, solely to close their existing run.
// Roles/tier from persisted params are never accepted: params contain identities only.
export async function reportRoute(params: ReportParams): Promise<TenantContext> {
  const route = await env.AUTH_DB.prepare('SELECT tier, database_binding AS binding FROM tenants WHERE org_id=?')
    .bind(params.orgId).first<{ tier: string; binding: string }>();
  if (route?.tier === 'shared' && route.binding === 'HYPERDRIVE') return { ...params, role: 'member', tier: 'shared', binding: 'HYPERDRIVE' };
  if (route?.tier === 'enterprise' && route.binding === 'HYPERDRIVE_ENTERPRISE') return { ...params, role: 'member', tier: 'enterprise', binding: 'HYPERDRIVE_ENTERPRISE' };
  throw new Error('Report tenant route unavailable.');
}

export async function withRun<T>(p: ReportParams, name: string,
  action: (db: Client, run: Run, ctx: TenantContext) => Promise<T>, requireMember = true, bookkeeping = false): Promise<T> {
  const ctx = await reportRoute(p);
  return forTenant(ctx, async db => {
    const { rows: [run] } = await db.query<Run>('SELECT billing_version,user_id,year,months,status,current_step,reason,approver_user_id FROM sales.report_runs WHERE org_id=$1 AND run_id=$2 FOR UPDATE', [p.orgId,p.runId]);
    if (!run || run.user_id !== p.userId) throw new ReportInputError('Report not found.');
    // The row lock orders this check against cancellation; even bookkeeping
    // must not execute another action after cancellation has been recorded.
    if (run.status === 'cancelled') throw new ReportCancelled('The report was cancelled.');
    if ((requireMember || name === 'publish' && !bookkeeping) && (await entitlement(db,p.orgId)).version !== run.billing_version)
      throw new ReportRefused('Company entitlement changed.');
    if (requireMember) {
      const current = await resolveTenant(env.AUTH_DB, p.userId, p.orgId);
      if (!current || current.binding !== ctx.binding) throw new ReportRefused('The report starter is no longer a member of this company, or its database route changed.');
    }
    if (!terminal.includes(run.status)) await db.query("UPDATE sales.report_runs SET current_step=$3,updated_at=now() WHERE org_id=$1 AND run_id=$2", [p.orgId,p.runId,name]);
    return action(db, run, ctx);
  }, 'write');
}

export async function startReport(year: number) {
  year = yearSchema.parse(year);
  const ctx = tenant();
  const current = await resolveTenant(env.AUTH_DB, ctx.userId, ctx.orgId);
  if (!current || current.binding !== ctx.binding) throw new ReportInputError('Company membership is required.');
  const runId = crypto.randomUUID();
  await forTenant(current, async (db, org) => {
    await requireAuthority(current);
    await db.query('INSERT INTO sales.report_runs(org_id,run_id,user_id,year,months,billing_version) VALUES ($1,$2,$3,$4,12,$5)', [org,runId,ctx.userId,year,await jobVersion(db,ctx)]);
  }, 'write');
  try {
    await requireAuthority(current);
    await observeOperation('workflow.create',ctx,()=>env.SALES_REPORT.create({ id: runId, params: { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, runId, months: 12 } }));
  } catch {
    // Creation can succeed even if its response is lost. Preserve the receipt,
    // never create a second run automatically, and let status reconcile it.
    return { runId, warning: 'Workflow start was not confirmed. Check this run before starting another; ask your administrator if it remains pending.' };
  }
  return { runId };
}

// Step 20 task path. Same durable Workflow as the fallback, but the requested
// span travels with the run so the Workflow can gate oversized reports before
// reading any data. The run ID doubles as the MCP task ID.
export async function startTaskReport(year: number, months: number) {
  year = yearSchema.parse(year);
  months = monthsSchema.parse(months);
  const ctx = tenant();
  const current = await resolveTenant(env.AUTH_DB, ctx.userId, ctx.orgId);
  if (!current || current.binding !== ctx.binding) throw new ReportInputError('Company membership is required.');
  const runId = crypto.randomUUID();
  await forTenant(current, async (db, org) => {
    await requireAuthority(current);
    await db.query('INSERT INTO sales.report_runs(org_id,run_id,user_id,year,months,billing_version) VALUES ($1,$2,$3,$4,$5,$6)', [org,runId,ctx.userId,year,months,await jobVersion(db,ctx)]);
  }, 'write');
  try {
    await requireAuthority(current);
    await observeOperation('workflow.create',ctx,()=>env.SALES_REPORT.create({ id: runId, params: { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, runId, months } }));
  } catch {
    return { runId, warning: 'Workflow start was not confirmed. Check this task before starting another; ask your administrator if it remains pending.' };
  }
  return { runId };
}

export async function reportStatus(runId: string) {
  const ctx = tenant();
  // Always authorize via RLS before touching the Workflow binding.
  const result = await forTenant(ctx, async (db, org) => {
    const { rows: [run] } = await db.query<Run & { summary: unknown }>(`SELECT r.user_id,r.year,r.status,r.current_step,r.reason,r.approver_user_id,
      CASE WHEN r.status='done' THEN p.summary ELSE NULL END AS summary
      FROM sales.report_runs r LEFT JOIN sales.reports p USING(org_id,run_id)
      WHERE r.org_id=$1 AND r.run_id=$2`, [org,runId]);
    if (!run) throw new ReportInputError('Report not found.');
    return run;
  });
  let status = result.status, reason = result.reason;
  if (!terminal.includes(status)) {
    // Recovery if the Workflow's failure-bookkeeping step itself could not reach Neon.
    try {
      const runtime = await observeOperation('workflow.status',ctx,async()=>(await observeOperation('workflow.get',ctx,()=>env.SALES_REPORT.get(runId))).status());
      if (runtime.status === 'errored') { status = 'failed'; reason = 'The report could not finish after retries.'; }
    } catch { /* A transient status lookup does not replace durable progress. */ }
  }
  return statusResult.parse({ status, currentStep: result.current_step,
    ...(status === 'done' ? { summary: result.summary } : {}),
    ...(['failed','refused','expired','cancelled'].includes(status) ? {
      failedStep: result.current_step, reason: reason ?? 'The report could not finish.',
      nextAction: 'Resolve the stated issue, then start a new report run.',
    } : {}),
  });
}

export async function approveReport(runId: string) {
  const ctx = tenant();
  // Same missing/foreign answer, including for non-admin callers.
  await forTenant(ctx, async (db, org) => {
    const { rows: [run] } = await db.query<Run>('SELECT status,approver_user_id FROM sales.report_runs WHERE org_id=$1 AND run_id=$2 FOR UPDATE', [org,runId]);
    if (!run) throw new ReportInputError('Report not found.');
    const current = await resolveTenant(env.AUTH_DB, ctx.userId, org);
    if (!current || current.role !== 'admin' || current.binding !== ctx.binding) throw new ReportInputError('Only a current company admin may approve reports.');
    if (run.status !== 'waiting') throw new ReportInputError('This report is not waiting for approval.');
    if (run.approver_user_id && run.approver_user_id !== ctx.userId) throw new ReportInputError('Another admin has already approved this run. Check its status.');
    await db.query('UPDATE sales.report_runs SET approver_user_id=$3,updated_at=now() WHERE org_id=$1 AND run_id=$2', [org,runId,ctx.userId]);
  }, 'write');
  try {
    const workflow = await observeOperation('workflow.get',ctx,()=>env.SALES_REPORT.get(runId));
    await requireAuthority(ctx, 'admin');
    await observeOperation('workflow.signal',ctx,()=>workflow.sendEvent({ type: APPROVAL_EVENT, payload: { approverId: ctx.userId } }));
  } catch { throw new ReportInputError('Approval delivery was not confirmed. Check status; if still waiting, the same admin can retry approval.'); }
  return { runId, approvalSent: true as const };
}

// A page transaction freezes its own reduced result. An uncertain commit can
// safely replay: the (org,run,page) key returns that result instead of re-reading.
export async function readReportPage(p: ReportParams, page: number, cursor: Cursor | null, upperOrderId: number) {
  return withRun(p, `read-page-${page}`, async (db, run) => {
    const { rows: [saved] } = await db.query<{ partial: PartialTotals }>('SELECT partial FROM sales.report_pages WHERE org_id=$1 AND run_id=$2 AND page=$3', [p.orgId,p.runId,page]);
    if (saved) return saved.partial;
    const { rows: [partial] } = await db.query<PartialTotals>(`WITH candidates AS MATERIALIZED (
      SELECT o.order_id,i.line_no,to_char(o.ordered_on,'YYYY-MM') AS month,
        o.customer_id,i.product_id,i.quantity,i.quantity*i.unit_price AS revenue
      FROM sales.orders o JOIN sales.order_items i USING(org_id,order_id)
      WHERE o.org_id=$1 AND o.ordered_on >= make_date($2,1,1) AND o.ordered_on < make_date($2,1,1)+($7::integer||' months')::interval
        AND o.order_id <= $3 AND (o.order_id,i.line_no)>($4::integer,$5::integer)
      ORDER BY o.order_id,i.line_no LIMIT ($6::integer+1)
    ), page AS MATERIALIZED (SELECT * FROM candidates ORDER BY order_id,line_no LIMIT $6) SELECT
      (SELECT jsonb_build_object('orderId',order_id,'line',line_no) FROM page ORDER BY order_id DESC,line_no DESC LIMIT 1) AS cursor,
      (SELECT count(*)>$6 FROM candidates) AS more,
      (SELECT count(DISTINCT order_id)::integer FROM page WHERE order_id<>$4) AS orders,
      (SELECT coalesce(sum(revenue),0)::text FROM page) AS revenue,
      coalesce((SELECT jsonb_agg(jsonb_build_object('key',month,'revenue',revenue::text) ORDER BY month)
        FROM (SELECT month,sum(revenue) AS revenue FROM page GROUP BY month) m),'[]'::jsonb) AS months,
      coalesce((SELECT jsonb_agg(jsonb_build_object('key',product_id,'revenue',revenue::text,'units',units::text) ORDER BY product_id)
        FROM (SELECT product_id,sum(revenue) AS revenue,sum(quantity) AS units FROM page GROUP BY product_id) m),'[]'::jsonb) AS products,
      coalesce((SELECT jsonb_agg(jsonb_build_object('key',customer_id,'revenue',revenue::text) ORDER BY customer_id)
        FROM (SELECT customer_id,sum(revenue) AS revenue FROM page GROUP BY customer_id) m),'[]'::jsonb) AS customers`,
    [p.orgId,run.year,upperOrderId,cursor?.orderId ?? 0,cursor?.line ?? 0,PAGE_SIZE,p.months]);
    if (new TextEncoder().encode(JSON.stringify(partial)).length > MAX_PARTIAL_BYTES) throw new Error('Report partial exceeds its size budget.');
    await requireAuthority((await reportRoute(p)));
    await db.query('INSERT INTO sales.report_pages(org_id,run_id,page,partial) VALUES ($1,$2,$3,$4)', [p.orgId,p.runId,page,JSON.stringify(partial)]);
    return partial;
  });
}

// SQL combines all page reductions inside Neon: full totals never enter
// Workflow state. Retrying the upsert replaces the same run's unpublished row.
export async function saveReport(p: ReportParams) {
  return withRun(p, 'save-report', async (db, run) => {
    await requireAuthority(await reportRoute(p));
    await db.query(`WITH pages AS MATERIALIZED (SELECT partial FROM sales.report_pages WHERE org_id=$1 AND run_id=$2),
      months AS (SELECT x->>'key' AS key,sum((x->>'revenue')::numeric) AS revenue FROM pages,
        LATERAL jsonb_array_elements(partial->'months') x GROUP BY x->>'key'),
      products AS (SELECT (x->>'key')::integer AS key,sum((x->>'revenue')::numeric) AS revenue,sum((x->>'units')::numeric) AS units FROM pages,
        LATERAL jsonb_array_elements(partial->'products') x GROUP BY x->>'key'),
      customers AS (SELECT (x->>'key')::integer AS key,sum((x->>'revenue')::numeric) AS revenue FROM pages,
        LATERAL jsonb_array_elements(partial->'customers') x GROUP BY x->>'key')
      INSERT INTO sales.reports(org_id,run_id,user_id,year,totals,summary)
      SELECT $1,$2,$3,$4,jsonb_build_object(
        'months',coalesce((SELECT jsonb_agg(jsonb_build_object('key',key,'revenue',revenue::text) ORDER BY key) FROM months),'[]'::jsonb),
        'products',coalesce((SELECT jsonb_agg(jsonb_build_object('key',key,'revenue',revenue::text,'units',units::text) ORDER BY key) FROM products),'[]'::jsonb),
        'customers',coalesce((SELECT jsonb_agg(jsonb_build_object('key',key,'revenue',revenue::text) ORDER BY key) FROM customers),'[]'::jsonb)),
      jsonb_build_object('year',$4::integer,'orders',(SELECT coalesce(sum((partial->>'orders')::integer),0) FROM pages),
        'revenue',(SELECT coalesce(sum((partial->>'revenue')::numeric),0)::text FROM pages),
        'products',(SELECT count(*) FROM products),'customers',(SELECT count(*) FROM customers))
      ON CONFLICT(org_id,run_id) DO UPDATE SET totals=EXCLUDED.totals,summary=EXCLUDED.summary
        WHERE sales.reports.published_at IS NULL`, [p.orgId,p.runId,p.userId,run.year]);
    return { saved: true };
  });
}

// Re-check both authorities INSIDE the publish step, after locking the run,
// immediately before publication. Refusal is a terminal value, never a retry.
export async function publishReport(p: ReportParams, approverId: string) {
  return withRun(p, 'publish', async (db, run, ctx) => {
    if (run.status === 'done' || run.status === 'publishing') return { published: true };
    if (run.status !== 'waiting') return { published: false };
    const authorities = await env.AUTH_DB.prepare(`SELECT
      EXISTS(SELECT 1 FROM member WHERE organizationId=?1 AND userId=?2 AND role='admin') AS admin,
      EXISTS(SELECT 1 FROM member WHERE organizationId=?1 AND userId=?3 AND role IN ('admin','member')) AS starter,
      EXISTS(SELECT 1 FROM tenants WHERE org_id=?1 AND database_binding=?4) AS route`)
      .bind(p.orgId,approverId,p.userId,ctx.binding).first<{ admin: number; starter: number; route: number }>();
    if (run.approver_user_id !== approverId || !authorities?.admin || !authorities.starter || !authorities.route) {
      await db.query("UPDATE sales.report_runs SET status='refused',reason=$3,finished_at=now(),updated_at=now() WHERE org_id=$1 AND run_id=$2",
        [p.orgId,p.runId,'Publication refused: the approver must still be a company admin and the starter must still be a member.']);
      return { published: false };
    }
    const result = await db.query('UPDATE sales.reports SET published_at=coalesce(published_at,now()),published_by=coalesce(published_by,$3) WHERE org_id=$1 AND run_id=$2 RETURNING run_id', [p.orgId,p.runId,approverId]);
    if (result.rowCount !== 1) throw new Error('Saved report missing.');
    await db.query("UPDATE sales.report_runs SET status='publishing',updated_at=now() WHERE org_id=$1 AND run_id=$2", [p.orgId,p.runId]);
    return { published: true };
  }, false);
}

export async function finishReport(p: ReportParams, status: ReportStatus, failedStep: string, reason?: string) {
  // Bookkeeping can finish a refused run after its starter's membership is gone.
  return withRun(p, failedStep, async (db, run) => {
    if (!terminal.includes(run.status)) await db.query(`UPDATE sales.report_runs SET status=$3,current_step=$4,
      reason=$5,updated_at=now(),finished_at=now() WHERE org_id=$1 AND run_id=$2`, [p.orgId,p.runId,status,failedStep,reason ?? null]);
    return { status: terminal.includes(run.status) ? run.status : status };
  }, false,true);
}
