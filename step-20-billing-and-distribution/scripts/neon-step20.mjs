import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { targets } from './targets.mjs';
import { applyMigrations, connectorRole } from './database.mjs';
import { sanitize } from './migration-diagnostics.mjs';

const host = 'ep-floral-field-bieymmw7.c-5.ap-southeast-1.aws.neon.tech';
const databases = ['neondb','stockroom_enterprise'];
const action = process.argv[2];
const owner = 'neondb_owner';
const files = readdirSync('db/migrations').filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
const expected = files.map(f=>createHash('sha256').update(
  readFileSync('db/migrations/'+f,'utf8').replace(/\r\n/g,'\n')).digest('hex'));
function check(ok,message) { if(!ok)throw new Error(message); }
const config=targets();
check(config.neonBranchId==='br-twilight-rain-bihh0im5' && config.neonHost===host &&
  config.neonComputeId==='ep-floral-field-bieymmw7' && config.neonProjectId==='shy-tree-03096015' &&
  connectorRole==='learn_mcp_step_20_connector','Wrong target');
check(files.length===25 && files[24]==='025_billing.sql','Unexpected migration set');
if (!['Migrate','Verify'].includes(action)) {
  console.log('Local target and 25 migration files checked. No connection opened.');
  process.exit(0);
}

async function connect(database,user,password,run) {
  const db=new pg.Client({host,port:5432,database,user,password,ssl:{rejectUnauthorized:true},
    options:'',connectionTimeoutMillis:15000,application_name:'step20-migration'});
  db.on('error',()=>console.error('Postgres connection interrupted.'));
  try {
    await db.connect();
    await db.query('BEGIN READ ONLY');
    const {rows:[who]}=await db.query('SELECT current_database() AS db, current_user AS role');
    check(who.db===database && who.role===user,'Unexpected database or role');
    await run(db);
  } finally {await db.end();}
}
async function ledger(db,complete) {
  const {rows}=await db.query('SELECT filename, checksum FROM public.schema_migrations ORDER BY filename');
  check(rows.length===25 || (!complete && [23,24].includes(rows.length)),'Expected Step 19 or 20 ledger');
  rows.forEach((row,i)=>check(row.filename===files[i] && row.checksum===expected[i],'Ledger mismatch at '+files[i]));
}
async function connectorCheck(db) {
  const {rows:[role]}=await db.query('SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user');
  check(role.rolcanlogin && !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb,'Unexpected connector privileges');
  const {rows}=await db.query("SELECT n.nspname||'.'||c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AND has_table_privilege(c.oid,'SELECT') AS secure FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE n.nspname IN ('sales','staging') AND c.relkind IN ('r','p')");
  const tables='customers categories products orders order_items company_settings company_playbook_settings policy_documents policy_passages imports import_rows report_runs report_pages reports event_settings event_outbox event_threshold_months billing_plans billing_sessions billing_events'.split(' ').map(n=>'sales.'+n).concat('staging.flat_sales');
  check(rows.length===tables.length && tables.every(n=>rows.some(r=>r.name===n && r.secure)),'Missing table, SELECT privilege or forced RLS');
  await db.query('COMMIT');
}

let phase='input';
const secrets=new Set();
try {
  let raw='';
  for await(const chunk of process.stdin.setEncoding('utf8'))raw+=chunk;
  let input;
  try {input=JSON.parse(raw);} catch {throw new Error('Invalid masked input');}
  check(input.owner && /^[a-zA-Z0-9]{32,128}$/.test(input.connector),'Invalid credentials format');
  secrets.add(input.owner);secrets.add(input.connector);
  process.env.NEON_CONNECTOR_PASSWORD=input.connector;
  if(action==='Migrate'){
    for(const name of databases){
      phase=name+' preflight';
      await connect(name,owner,input.owner,async db=>{
        await ledger(db,false);
        const {rows:[role]}=await db.query('SELECT rolsuper OR rolbypassrls AS allowed FROM pg_roles WHERE rolname=current_user');
        check(role.allowed,'Migration requires an administrator with RLS bypass');
        const {rows:[existing]}=await db.query('SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS present',[connectorRole]);
        await db.query('COMMIT');
        if(existing.present)await connect(name,connectorRole,input.connector,client=>client.query('COMMIT'));
      });
      console.log('PASS preflight '+name);
    }
    for(const name of databases){
      phase=name+' migration';
      await connect(name,owner,input.owner,async db=>{
        await ledger(db,false);
        await db.query('COMMIT');
        const applied=await applyMigrations(db);
        console.log(name+': '+(applied.join(', ')||'already current'));
      });
    }
  }
  for(const name of databases){
    phase=name+' verification';
    await connect(name,owner,input.owner,async db=>{await ledger(db,true);await db.query('COMMIT');});
    await connect(name,connectorRole,input.connector,connectorCheck);
    console.log('PASS '+name+': 25 checksums, connector login, 21 tables with forced RLS');
  }
} catch(error) {
  const cause=error.cause??error;
  console.error(phase, cause.code??'',sanitize(error.message,secrets));
  if(cause!==error)console.error(sanitize(cause.message,secrets));
  process.exitCode=1;
}
