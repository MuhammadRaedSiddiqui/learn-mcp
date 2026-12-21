import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { MEMBERSHIP_SQL, validateMemberships, validateResourceConfig } from './deployment-policy.mjs';
import { sanitize } from './migration-diagnostics.mjs';

// No fixtures, DDL or data writes. Every Neon connection uses BEGIN READ ONLY.
// Independent failures are collected; a receipt is issued only if ALL pass.
export async function runRemoteChecks(stage, deps) {
  assert.ok(['pre-deploy','post-seed'].includes(stage), 'Unknown remote check stage.');
  const { checkAccount, targets, tenantDatabases, connectorUrl, withClient, d1Json, cloudflare, config, accountId, log = console.log, error: logError = console.error } = deps;
  checkAccount();
  log('account: PASS (approved new account).');
  const t = targets(), urls = tenantDatabases();
  validateResourceConfig(config, t, accountId);
  if (stage === 'pre-deploy') {
    const databases = JSON.parse(cloudflare(['d1','list']));
    assert.ok(databases.some(d => d.uuid === t.d1DatabaseId && d.name === t.workerName+'-auth'), 'Step 20 D1 name and ID must exist in the approved account.');
    const namespaces = JSON.parse(cloudflare(['kv','namespaces','list']));
    assert.ok(namespaces.some(n => n.id === t.kvNamespaceId && n.title === t.workerName+'-tenant'), 'Step 20 KV name and ID must exist in the approved account.');
  }
  const results = [];
  const ownerPostSeed = stage === 'post-seed' && deps.ownerPostSeed === true;
  const extraSecrets = [urls.shared,urls.enterprise];
  if (!ownerPostSeed) extraSecrets.push(connectorUrl(urls.shared),connectorUrl(urls.enterprise));
  async function check(tier, name, fn) {
    try {
      const detail = await fn();
      results.push({tier,check:name,status:'PASS',detail:detail??''});
      log(`${tier}: ${name} PASS${detail?` (${detail})`:''}.`);
      return true;
    } catch(error) {
      const reason = sanitize(error?.message ?? 'Unknown check failure',extraSecrets);
      const code = typeof error?.code==='string' && /^[A-Z0-9_]+$/.test(error.code)?` ${error.code}`:'';
      results.push({tier,check:name,status:'FAIL',reason});
      logError(`${tier}: ${name} FAIL${code}: ${reason}`);
      return false;
    }
  }
  const companies = stage === 'post-seed' ? d1Json(`SELECT t.org_id,t.tier,t.database_binding,o.slug,
    (SELECT count(*) FROM member m WHERE m.organizationId=t.org_id AND m.role='admin') AS admins,
    (SELECT count(*) FROM member m WHERE m.organizationId=t.org_id AND m.role='member') AS members
    FROM tenants t JOIN organization o ON o.id=t.org_id
    WHERE o.slug IN ('stockroom-shared','stockroom-enterprise')`) : [];
  const tables = ['customers','categories','products','orders','order_items','company_settings',
    'company_playbook_settings','policy_documents','policy_passages','imports','import_rows',
    'report_runs','report_pages','reports','event_settings','event_outbox','event_threshold_months','billing_plans','billing_sessions','billing_events'].map(n=>`sales.${n}`).concat('staging.flat_sales');
  for (const tier of ['shared','enterprise']) {
    const database = tier==='shared'?'neondb':'stockroom_enterprise';
    const binding = tier==='shared'?'HYPERDRIVE':'HYPERDRIVE_ENTERPRISE';
    const own = companies.find(c=>c.tier===tier), foreign = companies.find(c=>c.tier!==tier);
    const routeOK = stage === 'post-seed' && await check(tier,'seeded D1 tenant',async()=>{
      assert.equal(companies.length,2,'Both seeded D1 companies are required.');
      assert.ok(own && foreign && own.org_id!==foreign.org_id,'Two different seeded company IDs are required.');
      assert.equal(own.slug,tier==='shared'?'stockroom-shared':'stockroom-enterprise');
      assert.equal(own.database_binding,binding,'Company database route must match its tier.');
      assert.ok(own.admins>=1,'Company needs an admin.');
      if(tier==='shared')assert.ok(own.members>=1,'Shared company needs its member.');
      return 'company, roles and route verified';
    });
    if (stage === 'pre-deploy') {
      await check(tier,'Hyperdrive origin',async()=>{
        const id = config.hyperdrive.find(h=>h.binding===binding)?.id;
        assert.match(id??'',/^[a-f0-9]{32}$/,'Hyperdrive ID must be configured.');
        const raw = cloudflare(['hyperdrive','get',id]);
        const hd = JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));
        const host = hd.origin?.host;
        const publicHost = typeof host==='string' && /^[a-z0-9.-]{1,253}$/i.test(host)?host:'[invalid hostname]';
        log(`${tier}: actual Hyperdrive host ${publicHost}; direct=${typeof host==='string'&&!/-pooler(?=\.)/i.test(host)?'yes':'no'}.`);
        const issues=[];
        if(host!==t.neonHost)issues.push('origin host does not equal the validated direct host');
        if(typeof host!=='string'||/-pooler(?=\.)/i.test(host))issues.push('origin must be direct, without -pooler');
        if(hd.origin?.database!==database)issues.push('origin database does not match '+database);
        if(hd.origin?.user!=='learn_mcp_step_20_connector')issues.push('origin user is not the restricted Step 20 connector');
        if(hd.caching?.disabled!==true)issues.push('query caching is not disabled');
        assert.equal(issues.length,0,issues.join('; '));
        return 'validated direct host, database, restricted connector and caching disabled';
      });
      await check(tier,'migration ledger',async()=>withClient(urls[tier],async db=>{
        await db.query('BEGIN READ ONLY');
        const actual=new Map((await db.query('SELECT filename,checksum FROM public.schema_migrations')).rows.map(r=>[r.filename,r.checksum]));
        const names=(await readdir('db/migrations')).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
        assert.equal(names.length,25,'All 25 source migrations must be present.');
        assert.deepEqual([...actual.keys()].sort(),names,'Migration ledger must contain exactly the 25 source migrations.');
        for(const name of names) {
          const source=(await readFile(`db/migrations/${name}`,'utf8')).replace(/\r\n/g,'\n');
          assert.equal(actual.get(name),createHash('sha256').update(source).digest('hex'),`Migration ${name} must match.`);
        }
        await db.query('COMMIT');
        return `${names.length} source checksums match (001–023)`;
      }));
    }
    const connection = ownerPostSeed ? urls[tier] : connectorUrl(urls[tier]);
    await check(tier,ownerPostSeed?'restricted owner session':'connector connection',async()=>withClient(connection,async db=>{
      await db.query('BEGIN READ ONLY');
      if (ownerPostSeed) {
        // The administrative login can bypass RLS. Never inspect tenant data
        // until the transaction-local role and effective policies are verified.
        await db.query('SET LOCAL ROLE learn_mcp_step_20_owner');
        await db.query('SET LOCAL row_security = on');
        const {rows:[identity]} = await db.query(`SELECT current_database() AS db,
          session_user AS login, current_user AS effective_role,
          current_setting('transaction_read_only') = 'on' AS readonly,
          NOT (rolsuper OR rolbypassrls) AS restricted
          FROM pg_roles WHERE rolname=current_user`);
        assert.ok(identity?.db===database && identity.login==='neondb_owner' &&
          identity.effective_role==='learn_mcp_step_20_owner' && identity.readonly && identity.restricted,
          'Expected a read-only Step 20 owner session without RLS bypass.');
        const {rows:[policy]} = await db.query(`SELECT bool_and(row_security_active(tbl::regclass)) AS active
          FROM unnest($1::text[]) AS expected(tbl)`,[tables]);
        assert.equal(policy?.active,true,'Row security must be active for every business table.');
      }
      // Savepoints isolate failed SQL checks without modifying persisted data.
      const sqlCheck=(name,fn)=>check(tier,name,async()=>{
        await db.query('SAVEPOINT remote_check');
        try { const value=await fn(); await db.query('RELEASE SAVEPOINT remote_check'); return value; }
        catch(error) { await db.query('ROLLBACK TO SAVEPOINT remote_check'); await db.query('RELEASE SAVEPOINT remote_check'); throw error; }
      });
      if (stage === 'pre-deploy') {
        await sqlCheck('connector privileges',async()=>{
          const {rows:[r]}=await db.query('SELECT current_user AS name,rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,rolreplication FROM pg_roles WHERE rolname=current_user');
          assert.equal(r.name,'learn_mcp_step_20_connector'); assert.equal(r.rolcanlogin,true);
          for(const flag of ['rolsuper','rolbypassrls','rolcreatedb','rolcreaterole','rolinherit','rolreplication'])assert.equal(r[flag],false,`Connector ${flag} must be false.`);
          const memberships = (await db.query(MEMBERSHIP_SQL)).rows;
          validateMemberships(memberships);
          const {rows:[service]} = await db.query("SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,rolreplication FROM pg_roles WHERE rolname='learn_mcp_step_20_outbox'");
          assert.ok(service,'Approved outbox role must exist.');
          for (const flag of ['rolcanlogin','rolsuper','rolbypassrls','rolcreatedb','rolcreaterole','rolinherit','rolreplication']) assert.equal(service[flag],false,`Outbox ${flag} must be false.`);
          return 'restricted login; exactly the approved outbox membership, no administrative or indirect grants';
        });
        await sqlCheck('current database',async()=>{
          assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name,database);
          return database;
        });
        await sqlCheck('forced RLS',async()=>{
          await db.query("SELECT set_config('app.tenant_id','',true)");
          const discovered=(await db.query("SELECT n.nspname||'.'||c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('sales','staging') AND c.relkind IN ('r','p')")).rows.map(r=>r.name).sort();
          assert.deepEqual(discovered,[...tables].sort(),'Every business table must be covered.');
          for(const table of tables) {
            const {rows:[p]}=await db.query('SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass',[table]);
            assert.ok(p?.relrowsecurity&&p.relforcerowsecurity,`ENABLE and FORCE RLS required on ${table}.`);
            assert.equal((await db.query(`SELECT count(*)::integer AS n FROM ${table}`)).rows[0].n,0,`No tenant must expose no rows from ${table}.`);
          }
          return `all ${tables.length} sales/staging tables enabled, forced, hidden without tenant`;
        });
      }
      if(routeOK) {
        await sqlCheck('seeded Neon tenant',async()=>{
          await db.query("SELECT set_config('app.tenant_id',$1,true)",[own.org_id]);
          const rows=(await db.query('SELECT org_id FROM sales.orders')).rows;
          assert.ok(rows.length>=11,'Expected base and demo orders.');
          assert.ok(rows.every(r=>r.org_id===own.org_id),'Only own-company orders may be visible.');
          return `${rows.length} own-company orders`;
        });
        await sqlCheck('foreign sentinels',async()=>{
          await db.query("SELECT set_config('app.tenant_id',$1,true)",[own.org_id]);
          assert.equal((await db.query('SELECT count(*)::integer AS n FROM sales.orders WHERE org_id=$1',[foreign.org_id])).rows[0].n,0,'Foreign company must be hidden.');
          assert.equal((await db.query("SELECT count(*)::integer AS n FROM sales.orders WHERE org_id='demo'")).rows[0].n,0,'Demo sentinel must be hidden.');
          await db.query("SELECT set_config('app.tenant_id','demo',true)");
          const n=(await db.query('SELECT count(*)::integer AS n FROM sales.orders')).rows[0].n;
          assert.ok(n>0,'Demo sentinel must actually contain rows.');
          return `foreign company/demo hidden; populated sentinel has ${n} orders`;
        });
        await sqlCheck('embeddings',async()=>{
          await db.query("SELECT set_config('app.tenant_id',$1,true)",[own.org_id]);
          const products=(await db.query('SELECT count(*)::integer AS n FROM sales.products')).rows[0].n;
          const vectors=(await db.query("SELECT count(*)::integer AS n FROM sales.products WHERE description_embedding IS NOT NULL AND description_embedding_model='@cf/baai/bge-m3'")).rows[0].n;
          assert.ok(products>0); assert.equal(vectors,products,'Every seeded product must have a real model vector.');
          const docs=(await db.query('SELECT document_id,embedding_model FROM sales.policy_documents ORDER BY document_id')).rows;
          assert.deepEqual(docs.map(r=>r.document_id),['credit','discounts','returns']);
          assert.ok(docs.every(r=>r.embedding_model==='@cf/baai/bge-m3'));
          const passages=(await db.query('SELECT document_id,count(*)::integer AS n FROM sales.policy_passages GROUP BY document_id ORDER BY document_id')).rows;
          assert.deepEqual(passages.map(r=>r.document_id),['credit','discounts','returns']);
          assert.ok(passages.every(r=>r.n>0));
          return `${vectors}/${products} product vectors, 3 policies, ${passages.reduce((n,r)=>n+r.n,0)} vector passages`;
        });
      }
      await db.query('COMMIT');
      return ownerPostSeed ? 'read-only, RLS active on all 21 tables' : 'read-only SQL checks completed';
    }));
  }
  const failures=results.filter(r=>r.status==='FAIL');
  log(`${stage} checks: ${results.length-failures.length} passed, ${failures.length} failed.`);
  // Only the pre-deploy command owns receipt persistence. Core and post-seed never write files.
  return { passed: failures.length === 0, stage, results, accountId, host:t.neonHost,
    projectId:t.neonProjectId, branchId:t.neonBranchId, checkedAt:Date.now(),
    resourceIds:[...config.d1_databases.map(x=>x.database_id),...config.kv_namespaces.map(x=>x.id),...config.hyperdrive.map(x=>x.id)] };
}
