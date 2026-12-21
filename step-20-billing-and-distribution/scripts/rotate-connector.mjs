import pg from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { MEMBERSHIP_SQL, validateMemberships } from './deployment-policy.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const account = 'f52d1711723566b5ceb0b8d053a697e8';
const host = 'ep-floral-field-bieymmw7.c-5.ap-southeast-1.aws.neon.tech';
const role = 'learn_mcp_step_20_connector';
const configs = [
  {id:'42fd1d162b444df195519cdd8f43be75', database:'neondb'},
  {id:'7c4ed4cb13f64b538da93ac5f0e1af0e', database:'stockroom_enterprise'},
];

function requireMatch(ok) { if (!ok) throw Error('Rotation guard failed'); }
export function localTarget(t) {
  requireMatch(t.neonProjectId === 'shy-tree-03096015' && t.neonBranchName === 'step-20' &&
    t.neonBranchId === 'br-twilight-rain-bihh0im5' && t.neonComputeId === 'ep-floral-field-bieymmw7' &&
    t.neonHost === host && t.cloudflareAccountId === account && t.workerName === 'learn-mcp-step-20' &&
    t.hyperdriveSharedId === configs[0].id && t.hyperdriveEnterpriseId === configs[1].id);
}

const project = 'shy-tree-03096015';
const branch = 'br-twilight-rain-bihh0im5';
const validPassword = value => typeof value === 'string' && /^[!-~]{12,256}$/.test(value);

// Never use CLI stdout, command arguments or SQL for the generated password.
export async function resetPassword(key, send = fetch, sleep = wait) {
  requireMatch(typeof key === 'string' && key.trim() && !/\s/.test(key));
  const base = 'https://console.neon.tech/api/v2/projects/' + project;
  async function request(path,method='GET') {
    const res = await send(base + path, {method,redirect:'error',signal:AbortSignal.timeout(60000),
      headers:{Authorization:'Bearer '+key,Accept:'application/json'}});
    if (!res.ok) throw new HttpStatus(res.status);
    return res.json();
  }
  const path = '/branches/' + branch + '/roles/' + role;
  const matches = r => r?.branch_id === branch && r.name === role;
  requireMatch(matches((await request(path)).role));
  // One POST only. A lost response does not make this operation safe to replay.
  const result = await request(path + '/reset_password','POST');
  requireMatch(matches(result.role) && validPassword(result.role.password) && Array.isArray(result.operations));
  for (const operation of result.operations) {
    const id = operation.id;
    requireMatch(typeof id === 'string' && /^[a-zA-Z0-9-]+$/.test(id));
    let op = operation;
    for (let i=0; ; i++) {
      requireMatch(op.id === id && op.project_id === project && (!op.branch_id || op.branch_id === branch));
      if (op.status === 'finished') break;
      requireMatch(i < 60 && ['scheduling','running','pending'].includes(op.status));
      await sleep(2000);
      op = (await request('/operations/' + id)).operation;
    }
  }
  return result.role.password;
}

// Migration 023 plus db/migrate-roles.sql. Verify effective privileges in each
// database under the real connector identity, without reading any tenant rows.
const writes = {
  orders:'I', order_items:'I', company_settings:'IU', company_playbook_settings:'IU',
  imports:'IU', import_rows:'IU', report_runs:'IU', report_pages:'IU', reports:'IU',
  policy_documents:'IUD', policy_passages:'IUD', event_settings:'IU', event_outbox:'IU',
  event_threshold_months:'I', customers:'', products:'', categories:''
};
export async function checkGrants(db) {
  const {rows:[access]} = await db.query(`SELECT rolcanlogin AND NOT
    (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication)
    AND has_schema_privilege('sales','USAGE') AND has_schema_privilege('staging','USAGE')
    AND NOT has_schema_privilege('sales','CREATE') AND NOT has_schema_privilege('staging','CREATE')
    AND has_sequence_privilege('sales.event_outbox_position_seq','USAGE')
    AND NOT has_sequence_privilege('sales.event_outbox_position_seq','UPDATE,SELECT')
    AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='learn_mcp_step_20_outbox'
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication))
    AS restricted FROM pg_roles WHERE rolname=current_user`);
  requireMatch(access?.restricted === true);
  validateMemberships((await db.query(MEMBERSHIP_SQL)).rows);
  const {rows} = await db.query(`SELECT n.nspname||'.'||c.relname AS name,
    c.relrowsecurity AND c.relforcerowsecurity AND has_table_privilege(c.oid,'SELECT')
    AND NOT has_table_privilege(c.oid,'TRUNCATE,REFERENCES,TRIGGER') AS secure,
    concat(CASE WHEN has_table_privilege(c.oid,'INSERT') THEN 'I' END,
           CASE WHEN has_table_privilege(c.oid,'UPDATE') THEN 'U' END,
           CASE WHEN has_table_privilege(c.oid,'DELETE') THEN 'D' END) AS allowed
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('sales','staging') AND c.relkind IN ('r','p')`);
  const expected = new Map(Object.entries(writes).map(([name,mask])=>['sales.'+name,mask]));
  expected.set('staging.flat_sales','');
  requireMatch(rows.length === expected.size);
  for (const row of rows) {
    requireMatch(row.secure === true && expected.get(row.name) === row.allowed && expected.delete(row.name));
  }
}

function checkConfig(hd, target) {
  const o = hd?.origin;
  requireMatch(hd?.id === target.id && typeof hd.name === 'string' && hd.name.length &&
    hd.caching?.disabled === true && o?.host === host && o.database === target.database &&
    o.user === role && o.port === 5432 && ['postgres','postgresql'].includes(o.scheme) &&
    !o.service_id && !o.access_client_id && !hd.integration);
  return {name:hd.name, caching:{disabled:true}, origin:{
    scheme:o.scheme, host, database:target.database, port:5432, user:role
  }};
}

const transient = new Set(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE','EAI_AGAIN','08001','08006','57P03']);
function reason(err) {
  const code = err?.code;
  if (transient.has(code)) return code;
  if (code === '28P01') return '28P01 password rejected';
  if (code === '42501') return '42501 insufficient privilege';
  if (code === 'ENOTFOUND') return 'ENOTFOUND host lookup failed';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') return 'TLS certificate validation failed';
  if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return 'SQLSTATE ' + code;
  if (err?.message === 'timeout expired') return 'ETIMEDOUT';
  if (err?.message === 'Connection terminated unexpectedly') return 'ECONNRESET';
  if (err?.message === 'Query read timeout') return 'query timeout';
  return 'no recognized error code';
}

class DatabaseFailure extends Error {}
async function database({Client,log,sleep}, database, user, password) {
  let db, interrupted, step = 'connect';
  // A direct connection requests compute wake-up. Only connect() may be
  // replayed, always with a fresh socket and before any SQL is submitted.
  try {
    for (let attempt=1; attempt<=2; attempt++) {
      db = new Client({host, port:5432, database, user, password,
        ssl:{rejectUnauthorized:true}, connectionTimeoutMillis:60000, query_timeout:60000,
        application_name:'step20-rotation'});
      const current = db;
      current.on('error', err => { if (current === db) interrupted = err; });
      try { await db.connect(); break; }
      catch (err) {
        if (attempt !== 1 || !transient.has(reason(err))) throw err;
        await db.end().catch(()=>{});
        db = undefined;
        interrupted = undefined;
        log(database + ' connect ' + reason(err) + '. Waiting 5s for possible compute wake-up. One connection retry.');
        await sleep(5000);
      }
    }
    step = 'BEGIN';
    await db.query('BEGIN READ ONLY');
    step = 'database and role identity';
    const {rows:[who]} = await db.query('SELECT current_database() AS db, current_user AS username');
    requireMatch(who?.db === database && who.username === user);
    step = 'restricted grants and forced RLS';
    await checkGrants(db);
    if (interrupted) throw interrupted;
    step = 'COMMIT';
    const result = await db.query('COMMIT');
    if (result.command === 'ROLLBACK') step = 'server rollback';
    requireMatch(result.command === 'COMMIT');
  } catch (err) {
    const cause = reason(err);
    let state = 'Read-only check inconclusive.';
    if (step === 'connect' && err?.code === '28P01') {
      state = 'Connector login rejected for this candidate.';
    }
    throw new DatabaseFailure(user + ' on ' + database + ' at ' + step + ' (' + cause + '). ' + state);
  } finally {
    // Cleanup cannot invalidate a COMMIT already acknowledged by PostgreSQL.
    if (db) await db.end().catch(()=>log('Connection cleanup warning for ' + database));
  }
}

export function apiClient(token, send = fetch) {
  requireMatch(typeof token === 'string' && token.length > 0);
  return async (path, body) => {
    const res = await send('https://api.cloudflare.com/client/v4/accounts/' + account + path, {
      method:body ? 'PUT' : 'GET', redirect:'error', signal:AbortSignal.timeout(60000),
      headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'},
      body:body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) throw new HttpStatus(res.status);
    const data = await res.json();
    requireMatch(data.success === true);
    return data.result;
  };
}
class HttpStatus extends Error {
  constructor(status) { super(); this.status = Number(status); }
}

export async function run(action, {verifyNeon, api, read, Client = pg.Client, log = console.log, sleep = wait, neonSend = fetch}) {
  let stage = 'Neon target', resetStarted = false;
  const connection = {Client, log, sleep};
  async function checkLogins(password) {
    for (const {database:db} of configs) {
      stage = 'connector login ' + db;
      await database(connection, db, role, password);
      log('PASS read-only connector login ' + db + ', restricted grants and forced RLS on 18 tables');
    }
  }
  try {
    requireMatch(['preflight','rotate','check'].includes(action));
    await verifyNeon();
    if (action === 'check') {
      stage = 'masked candidate';
      const {connector} = await read();
      requireMatch(validPassword(connector));
      await checkLogins(connector);
      log('PASS CheckConnector: candidate accepted on both databases. No changes made.');
      return true;
    }
    stage = 'Cloudflare account';
    const request = await api();
    requireMatch((await request('')).id === account);
    const plans = [];
    for (const target of configs) {
      stage = 'check Hyperdrive ' + target.database;
      const path = '/hyperdrive/configs/' + target.id;
      plans.push({target,path,body:checkConfig(await request(path),target)});
    }
    log('PASS Step 20 Neon target, Cloudflare account and both Hyperdrive origins');
    if (action === 'preflight') return true;

    stage = 'masked Neon API key';
    const {apiKey} = await read();
    requireMatch(typeof apiKey === 'string' && apiKey.trim());
    stage = 'Neon role lookup, password reset or operation status';
    resetStarted = true;
    const password = await resetPassword(apiKey,neonSend,sleep);
    log('PASS Neon reset completed for ' + role);
    await checkLogins(password);
    for (const {target,path,body} of plans) {
      stage = 'update Hyperdrive ' + target.database;
      await request(path, {...body, origin:{...body.origin,password}});
      stage = 'read back Hyperdrive ' + target.database;
      const actual = checkConfig(await request(path),target);
      requireMatch(actual.name === body.name && actual.origin.scheme === body.origin.scheme);
      log('PASS Hyperdrive ' + target.database + ' updated, caching disabled');
    }
    log('PASS RotateConnector');
    return true;
  } catch (error) {
    // Driver/API errors can contain SQL, request bodies or secrets. Never relay them.
    if (resetStarted) log('Neon password may have changed. Check completed stages. Do not repeat the reset blindly.');
    if (error instanceof DatabaseFailure) {
      log('STOP ' + error.message);
      return false;
    }
    const code = error instanceof HttpStatus ? ' HTTP ' + error.status : '';
    log('STOP ' + stage + code + '. No further operations attempted.');
    return false;
  }
}

async function main() {
  localTarget(JSON.parse(readFileSync(new URL('../resource-targets.json',import.meta.url),'utf8')));
  const checkOnly = process.argv[2] === 'check';
  if (checkOnly && process.argv.length === 3) {
    console.log('PASS offline CheckConnector target. No prompts, network or writes.');
    return;
  }
  // cf 1.1.0 takes --body via argv. Reuse its installed auth provider instead.
  // Fail closed on package layout changes. Import alone does not request a token.
  const getToken = checkOnly ? undefined : (await import('../node_modules/cf/dist/auth-token-CocT-upK.mjs')).t;
  requireMatch(checkOnly || typeof getToken === 'function');
  if (process.argv.length === 2) {
    console.log('PASS offline target and CLI adapter. No prompts, network or writes.');
    return;
  }
  requireMatch(process.argv.length === 4 && process.argv[3] === '--execute-remote');
  requireMatch(!process.env.NODE_DEBUG && !process.env.SSLKEYLOGFILE && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0');
  const ok = await run(process.argv[2], {
    verifyNeon() {
      const result = spawnSync('pwsh',['-NoProfile','-File','scripts/neon-step20.ps1','-Action','CheckTarget'],
        {stdio:['ignore','ignore','ignore'],timeout:120000});
      requireMatch(result.status === 0);
    },
    api:async () => apiClient(await getToken()),
    async read() {
      let raw = '';
      for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk;
      return JSON.parse(raw);
    }
  });
  if (!ok) process.exitCode = 1;
}

if (import.meta.main) await main().catch(() => {
  console.error('STOP local target, runtime or CLI adapter check failed.');
  process.exitCode = 1;
});
