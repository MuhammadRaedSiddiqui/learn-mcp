import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { APPROVAL_EVENT, MAX_PAGES, ReportRefused, reportParams, type Cursor, type ReportParams } from './report-schema';
import { finishReport, publishReport, readReportPage, saveReport, withRun } from './reports';

export const DATABASE_RETRY = { retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' }, timeout: '2 minutes' } as const;

export class GenerateSalesReport extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: WorkflowEvent<ReportParams>, step: WorkflowStep) {
    const p = reportParams.parse(event.payload);
    let currentStep = 'initialize';
    const databaseStep = async <T extends Rpc.Serializable<T>>(name: string, action: () => Promise<T>) => {
      currentStep = name;
      return step.do(name, DATABASE_RETRY, async () => {
        try { return await action(); }
        catch (error) {
          if (error instanceof ReportRefused) throw new NonRetryableError(error.message, 'ReportRefused');
          throw error;
        }
      });
    };
    try {
      // Idempotent initialization: return one durable high-watermark; no raw rows.
      const initial = await databaseStep('initialize', () => withRun(p, 'initialize', async (db, run) => {
        await db.query("UPDATE sales.report_runs SET status='running' WHERE org_id=$1 AND run_id=$2 AND status='pending'", [p.orgId,p.runId]);
        const { rows: [row] } = await db.query<{ upper: number }>(`UPDATE sales.report_runs SET upper_order_id=coalesce(upper_order_id,
          (SELECT coalesce(max(order_id),0)::integer FROM sales.orders WHERE org_id=$1 AND ordered_on>=make_date($3,1,1) AND ordered_on<make_date($3+1,1,1)))
          WHERE org_id=$1 AND run_id=$2 RETURNING upper_order_id AS upper`, [p.orgId,p.runId,run.year]);
        return row;
      }));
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
      const failedStep = currentStep;
      const refused = error instanceof Error && (error.name === 'ReportRefused' || error instanceof ReportRefused);
      return await databaseStep('record-failure', () => finishReport(p, refused ? 'refused' : 'failed', failedStep,
        refused ? 'The report starter is no longer authorized for this company.' :
          failedStep.startsWith('read-page-') ? 'Sales data could not be read after retries, or this report exceeded the supported page limit.' :
          'The report could not finish after database retries. Ask an administrator to check the database, then start a new run.'));
    }
  }
}
