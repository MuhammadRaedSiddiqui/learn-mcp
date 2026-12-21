import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { env } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { APPROVAL_EVENT, MAX_PAGES, ReportCancelled, ReportRefused, SIZE_CONFIRM_EVENT, reportParams, type Cursor, type ReportParams } from './report-schema';
import { finishReport, publishReport, readReportPage, saveReport, withRun } from './reports';
import { resolveTenant } from './tenant';
import { AuthorityRefused } from './authority';
import { observeOperation } from './observability';

export const DATABASE_RETRY = { retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' }, timeout: '2 minutes' } as const;

export class GenerateSalesReport extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: WorkflowEvent<ReportParams>, step: WorkflowStep) {
    const params = reportParams.safeParse(event.payload);
    if (!params.success) throw new NonRetryableError('Invalid report job envelope.');
    const p = params.data;
    let currentStep = 'initialize';
    const databaseStep = async <T extends Rpc.Serializable<T>>(name: string, action: () => Promise<T>) => {
      currentStep = name;
      return step.do(name, DATABASE_RETRY, async () => {
        try { return await observeOperation('workflow.step',p,action); }
        catch (error) {
          // Keep the default name: the Workflow runtime uses it to suppress retries.
          if (error instanceof ReportCancelled) throw new NonRetryableError('The report was cancelled.');
          if (error instanceof ReportRefused || error instanceof AuthorityRefused) throw new NonRetryableError('The report starter is no longer authorized.', 'ReportRefused');
          // Workflow retries serialize and log thrown exceptions. Never let a
          // database driver message (which may contain credentials) cross it.
          throw new Error('Report database step failed. Retry using the configured policy.');
        }
      });
    };
    try {
      // Idempotent initialization: return one durable high-watermark; no raw rows.
      const initial = await databaseStep('initialize', () => withRun(p, 'initialize', async (db, run) => {
        await db.query("UPDATE sales.report_runs SET status='running' WHERE org_id=$1 AND run_id=$2 AND status='pending'", [p.orgId,p.runId]);
        const { rows: [row] } = await db.query<{ upper: number }>(`UPDATE sales.report_runs SET upper_order_id=coalesce(upper_order_id,
          (SELECT coalesce(max(order_id),0)::integer FROM sales.orders WHERE org_id=$1 AND ordered_on>=make_date($3,1,1) AND ordered_on<make_date($3,1,1)+($4::integer||' months')::interval))
          WHERE org_id=$1 AND run_id=$2 RETURNING upper_order_id AS upper`, [p.orgId,p.runId,run.year,p.months]);
        return row;
      }));
      // Reports over 12 months wait for the starter's own confirmation before
      // reading any data. The Task layer surfaces this wait as input_required
      // and answers it with tasks/update, which delivers the event below.
      if (p.months > 12) {
        await databaseStep('size-confirm', () => withRun(p, 'size-confirm', async db => {
          // The run is already 'running' (initialize flipped it from pending),
          // so this only moves the durable step marker to the gate.
          await db.query("UPDATE sales.report_runs SET current_step='size-confirm',updated_at=now() WHERE org_id=$1 AND run_id=$2", [p.orgId,p.runId]);
          return { waiting: true };
        }, false));
        currentStep = 'size-confirm';
        let answer: { payload: { confirmed: boolean; confirmerId: string } };
        try {
          // Same 24-hour working-day window as the approval wait below.
          answer = await step.waitForEvent<{ confirmed: boolean; confirmerId: string }>('size-confirm-event', { type: SIZE_CONFIRM_EVENT, timeout: '24 hours' });
        } catch {
          return await databaseStep('expire', () => finishReport(p, 'expired', 'size-confirm', 'Size confirmation was not received within 24 hours. Start a new report.'));
        }
        // Re-check authority after the wait, mirroring the publish step: only
        // the still-member starter's own answer counts, and a decline cancels.
        const gate = await databaseStep('size-confirmed', () => withRun(p, 'size-confirmed', async db => {
          const refuse = async (reason: string) => {
            await db.query(`UPDATE sales.report_runs SET status='cancelled',current_step='size-confirm',reason=$3,finished_at=now(),updated_at=now()
              WHERE org_id=$1 AND run_id=$2 AND status NOT IN ('done','expired','refused','failed','cancelled')`,
              [p.orgId,p.runId,reason]);
            return { proceed: false };
          };
          if (!answer.payload.confirmed) return refuse('The starter cancelled the report during size confirmation.');
          if (answer.payload.confirmerId !== p.userId) return refuse('The size confirmation did not come from the report starter.');
          const current = await resolveTenant(env.AUTH_DB, p.userId, p.orgId);
          if (!current) return refuse('The starter is no longer a member of this company, so the task was cancelled.');
          await db.query("UPDATE sales.report_runs SET current_step='confirmed',updated_at=now() WHERE org_id=$1 AND run_id=$2", [p.orgId,p.runId]);
          return { proceed: true };
        }, false));
        if (!gate.proceed) return { status: 'cancelled' };
      }
      let cursor: Cursor | null = null;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) throw new Error('Report page limit reached.');
        const partial = await databaseStep(`read-page-${page}`, () => readReportPage(p, page, cursor, initial.upper));
        cursor = partial.cursor;
        if (!partial.more) break;
      }
      await databaseStep('save-report', () => saveReport(p));
      // Repeating this transition preserves any already recorded approval.
      await databaseStep('await-approval', () => withRun(p, 'await-approval', async db => {
        await db.query("UPDATE sales.report_runs SET status='waiting',updated_at=now() WHERE org_id=$1 AND run_id=$2 AND status='running'", [p.orgId,p.runId]);
        return { waiting: true };
      }));
      currentStep = 'approval-event';
      let approval: { payload: { approverId: string } };
      try {
        // Waiting persists state and releases CPU; no polling loop or open DB connection.
        // Docs permit 1 second–365 days. 24 hours gives a manager a working day.
        approval = await step.waitForEvent<{ approverId: string }>('approval-event', { type: APPROVAL_EVENT, timeout: '24 hours' });
      } catch {
        return await databaseStep('expire', () => finishReport(p, 'expired', 'approval-event', 'Approval was not received within 24 hours. Start a new report.'));
      }
      const published = await databaseStep('publish', () => publishReport(p, approval.payload.approverId));
      if (!published.published) return { status: 'refused' };
      // Publication and completion are separately durable, idempotent operations.
      return await databaseStep('mark-done', () => finishReport(p, 'done', 'done'));
    } catch (error) {
      // The step has already stopped without retries. Do not schedule failure
      // bookkeeping or any other work for a cancelled run.
      // Step errors may cross an RPC boundary as Error with a prefixed message.
      if (error instanceof Error && (error instanceof ReportCancelled ||
        (error.name === 'NonRetryableError' && error.message === 'The report was cancelled.') ||
        error.message === 'NonRetryableError: The report was cancelled.')) {
        return { status: 'cancelled' };
      }
      const failedStep = currentStep;
      const refused = error instanceof Error && (error.name === 'ReportRefused' || error instanceof ReportRefused);
      return await databaseStep('record-failure', () => finishReport(p, refused ? 'refused' : 'failed', failedStep,
        refused ? 'The report starter is no longer authorized or the company entitlement changed.' :
          failedStep.startsWith('read-page-') ? 'Sales data could not be read after retries, or this report exceeded the supported page limit.' :
          'The report could not finish after database retries. Ask an administrator to check the database, then start a new run.'));
    }
  }
}
