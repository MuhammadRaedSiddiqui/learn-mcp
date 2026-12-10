// Builds reviewable SQL from public source files only. No database connection,
// environment file, password, or migration execution is involved.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';

const directory = new URL('../db/migrations/', import.meta.url);
const files = (await readdir(directory)).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
const migrations = await Promise.all(files.map(async name => {
  const sql = (await readFile(new URL(name, directory), 'utf8')).replace(/\r\n/g, '\n');
  return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
}));
const history = migrations.filter(file => file.name < '011_');
const pending = migrations.filter(file => file.name >= '011_');
if (history.length !== 10 || pending.length !== 2) throw new Error('Review the migration set before preparing a new bundle.');

const sql = [
  '-- REVIEW ONLY until the user approves. Run separately in neondb and stockroom_enterprise',
  '-- on the step-10 Neon branch. Never select an earlier branch. No passwords in this file.',
  'BEGIN;',
  "SELECT pg_advisory_xact_lock(5030501);",
  `DO $preflight$
DECLARE expected record;
BEGIN
  IF current_database() NOT IN ('neondb', 'stockroom_enterprise') THEN
    RAISE EXCEPTION 'Select neondb or stockroom_enterprise on the step-10 branch.';
  END IF;
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'Expected a copy of the fully migrated Step 09 database.';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
${history.map(file => `    ('${file.name}', '${file.checksum}')`).join(',\n')}
  ) AS inherited(filename, checksum) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.schema_migrations m
      WHERE m.filename = expected.filename AND m.checksum = expected.checksum) THEN
      RAISE EXCEPTION 'Missing or changed inherited migration: %', expected.filename;
    END IF;
  END LOOP;
END
$preflight$;`,
  await readFile(new URL('../db/provision-step10-owner.sql', import.meta.url), 'utf8'),
  await readFile(new URL('../db/bootstrap-owner.sql', import.meta.url), 'utf8'),
  'SET LOCAL ROLE learn_mcp_step_10_owner;',
  ...pending.map((file, index) => `DO $step10_${index}$
DECLARE recorded text;
BEGIN
  SELECT checksum INTO recorded FROM public.schema_migrations WHERE filename = '${file.name}';
  IF recorded IS NULL THEN
${file.sql}
    INSERT INTO public.schema_migrations (filename, checksum)
      VALUES ('${file.name}', '${file.checksum}');
  ELSIF recorded <> '${file.checksum}' THEN
    RAISE EXCEPTION 'Applied migration changed: ${file.name}';
  END IF;
END
$step10_${index}$;`),
  `DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class
    WHERE oid = 'sales.company_playbook_settings'::regclass
      AND relrowsecurity AND relforcerowsecurity
      AND relowner = 'learn_mcp_step_10_owner'::regrole) THEN
    RAISE EXCEPTION 'Playbook table must have forced RLS and the Step 10 owner.';
  END IF;
END
$verify$;`,
  'COMMIT;',
].join('\n\n') + '\n';
await writeFile(new URL('../db/step10-upgrade.sql', import.meta.url), sql);
console.log('Prepared db/step10-upgrade.sql for review only. No database was contacted.');
