-- Step 14: task-based reports. The size-confirmation gate needs the requested
-- span on the run row, and system/user cancellation needs its own terminal state.
ALTER TABLE sales.report_runs
  ADD COLUMN months INTEGER NOT NULL DEFAULT 12 CHECK (months BETWEEN 1 AND 36);
-- The inline check from 015_sales_reports.sql is auto-named report_runs_status_check.
ALTER TABLE sales.report_runs DROP CONSTRAINT report_runs_status_check;
ALTER TABLE sales.report_runs ADD CONSTRAINT report_runs_status_check CHECK (status IN
  ('pending','running','waiting','publishing','done','expired','refused','failed','cancelled'));
-- Table-level grants and tenant-isolation policies from 015 cover the new
-- column and value unchanged; no per-column grant or policy change is needed.
