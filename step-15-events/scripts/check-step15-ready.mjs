// Read-only remote readiness check. This step tests Events, not a new embedding/AI ingestion run.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {checkAccount,d1Json,cloudflare} from './cloudflare.mjs';
import {targets,ACCOUNT_ID} from './targets.mjs';
import {tenantDatabases,connectorUrl,withClient,withErrorReporting} from './database.mjs';

await withErrorReporting(async()=>{
  checkAccount();
  const t=targets(),urls=tenantDatabases(),config=JSON.parse(await readFile('wrangler.jsonc','utf8'));
  const companies=d1Json("SELECT t.org_id,t.tier,t.database_binding FROM tenants t JOIN organization o ON o.id=t.org_id WHERE o.slug IN ('stockroom-shared','stockroom-enterprise')");
  assert.equal(companies.length,2,'Seed both Step 15 companies first.');
  const files=(await readdir('db/migrations')).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  for(const tier of ['shared','enterprise']) {
    const own=companies.find(c=>c.tier===tier),other=companies.find(c=>c.tier!==tier);
    assert.ok(own&&other);
    const binding=tier==='shared'?'HYPERDRIVE':'HYPERDRIVE_ENTERPRISE';
    assert.equal(own.database_binding,binding);
    const raw=cloudflare(['hyperdrive','get',config.hyperdrive.find(h=>h.binding===binding).id]);
    const hd=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));
    assert.equal(hd.origin.host,t.neonHost);assert.equal(hd.origin.user,'learn_mcp_step_15_connector');
    assert.equal(hd.origin.database,tier==='shared'?'neondb':'stockroom_enterprise');assert.equal(hd.caching.disabled,true);
    await withClient(urls[tier],async db=>{
      await db.query('BEGIN READ ONLY');
      const ledger=new Map((await db.query('SELECT filename,checksum FROM public.schema_migrations')).rows.map(r=>[r.filename,r.checksum]));
      for(const file of files)assert.equal(ledger.get(file),createHash('sha256').update((await readFile('db/migrations/'+file,'utf8')).replace(/\r\n/g,'\n')).digest('hex'));
      await db.query('COMMIT');
    });
    await withClient(connectorUrl(urls[tier]),async db=>{
      await db.query('BEGIN READ ONLY');
      const {rows:[role]}=await db.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user');
      assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
      const tables=(await db.query("SELECT n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('sales','staging') AND c.relkind='r'")).rows;
      assert.ok(tables.some(r=>r.relname==='event_outbox'));
      await db.query("SELECT set_config('app.tenant_id','',true)");
      for(const table of tables) {
        assert.ok(table.relrowsecurity&&table.relforcerowsecurity);
        assert.match(table.nspname,/^[a-z_]+$/);assert.match(table.relname,/^[a-z_]+$/);
        assert.equal((await db.query(`SELECT count(*)::integer AS n FROM ${table.nspname}.${table.relname}`)).rows[0].n,0);
      }
      await db.query("SELECT set_config('app.tenant_id',$1,true)",[own.org_id]);
      assert.ok((await db.query('SELECT count(*)::integer AS n FROM sales.orders WHERE org_id=$1',[own.org_id])).rows[0].n>=3);
      for(const table of ['orders','event_outbox','event_settings','event_threshold_months'])assert.equal((await db.query(`SELECT count(*)::integer AS n FROM sales.${table} WHERE org_id=$1`,[other.org_id])).rows[0].n,0);
      await db.query('COMMIT');
    });
    console.log(`${tier}: migration checksums, Hyperdrive origin, non-bypass role, forced RLS and cross-company reads PASS.`);
  }
  const resourceIds=[...config.d1_databases.map(x=>x.database_id),...config.kv_namespaces.map(x=>x.id),...config.hyperdrive.map(x=>x.id)];
  await mkdir('.wrangler',{recursive:true});
  await writeFile('.wrangler/remote-checks.json',JSON.stringify({passed:true,accountId:ACCOUNT_ID,host:t.neonHost,projectId:t.neonProjectId,branchId:t.neonBranchId,checkedAt:Date.now(),resourceIds}));
  console.log('Step 15 deployment readiness PASS. No remote rows changed.');
});
