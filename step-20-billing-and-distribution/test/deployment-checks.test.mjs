import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { runRemoteChecks } from '../scripts/remote-tenancy-checks.mjs';
import { maskedDependencies, runPreDeploy } from '../scripts/check-remote-tenancy.mjs';
import { MEMBERSHIP_SQL, validateMemberships, validateReceiptStage, validateResourceConfig } from '../scripts/deployment-policy.mjs';
import { PGlite } from '@electric-sql/pglite';

// All settings, SQL responses and Cloudflare responses are public fixtures.
// No real credentials, network calls, or on-disk receipt writes occur here.
const approved = {member:'learn_mcp_step_20_connector',role:'learn_mcp_step_20_outbox',admin_option:false};
const flags = {rolcanlogin:false,rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false,rolreplication:false};
const tables = ['customers','categories','products','orders','order_items','company_settings',
  'company_playbook_settings','policy_documents','policy_passages','imports','import_rows',
  'report_runs','report_pages','reports','event_settings','event_outbox','event_threshold_months','billing_plans','billing_sessions','billing_events'].map(n=>`sales.${n}`).concat('staging.flat_sales');
const documents = ['credit','discounts','returns'];
const recordedTargets = JSON.parse(readFileSync(new URL('./mock-targets.json', import.meta.url), 'utf8'));
const parentTargets = JSON.parse(readFileSync(new URL('../../step-19-generative-ui-dashboard/resource-targets.json', import.meta.url), 'utf8'));

test('masked preflight uses only the two Step 20 databases, without a private file', () => {
  const target = JSON.parse(readFileSync(new URL('../resource-targets.json', import.meta.url), 'utf8'));
  const deps = {targets:()=>target,tenantDatabases:()=>assert.fail('unexpected private file access')};
  const fake = JSON.stringify({owner:'fixture/@%:#', connector:'x'.repeat(32)});
  const masked = maskedDependencies(fake,deps);
  const urls = masked.tenantDatabases();
  for (const [tier,db] of [['shared','neondb'],['enterprise','stockroom_enterprise']]) {
    const owner = new URL(urls[tier]);
    const connector = new URL(masked.connectorUrl(urls[tier]));
    assert.equal(decodeURIComponent(owner.password),'fixture/@%:#');
    assert.equal(owner.username,'neondb_owner');
    assert.equal(connector.username,'learn_mcp_step_20_connector');
    for (const url of [owner,connector]) {
      assert.equal(url.hostname,target.neonHost);
      assert.equal(url.pathname,'/'+db);
      assert.equal(url.searchParams.get('sslmode'),'verify-full');
    }
  }
  assert.throws(()=>masked.connectorUrl('unknown'),/Unrecognized/);
  assert.throws(()=>maskedDependencies('malformed',deps),/Invalid masked input/);
  target.neonHost=parentTargets.neonHost;
  assert.throws(()=>maskedDependencies(fake,deps),/Unexpected Step 20/);
});

async function fixture(options={}) {
  const target = structuredClone(recordedTargets);
  const config = {account_id:target.cloudflareAccountId,name:target.workerName,vars:{BETTER_AUTH_URL:target.workerOrigin},
    d1_databases:[{binding:'AUTH_DB',database_name:'learn-mcp-step-20-auth',database_id:target.d1DatabaseId}],
    kv_namespaces:[{binding:'TENANT_KV',id:target.kvNamespaceId}],
    hyperdrive:[{binding:'HYPERDRIVE',id:target.hyperdriveSharedId},{binding:'HYPERDRIVE_ENTERPRISE',id:target.hyperdriveEnterpriseId}]};
  const names=(await readdir('db/migrations')).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
  const ledger=await Promise.all(names.map(async filename=>({filename,checksum:createHash('sha256')
    .update((await readFile(`db/migrations/${filename}`,'utf8')).replace(/\r\n/g,'\n')).digest('hex')})));
  const queries=[],calls=[],failures=[];
  const companies=['shared','enterprise'].map(tier=>({tier,org_id:`test-${tier}`,slug:`stockroom-${tier}`,
    database_binding:tier==='shared'?'HYPERDRIVE':'HYPERDRIVE_ENTERPRISE',admins:1,members:tier==='shared'?1:0}));
  const deps={accountId:target.cloudflareAccountId,config,targets:()=>target,
    checkAccount:()=>{calls.push('account');if(options.accountFailure)throw new Error('Wrong account.');},
    tenantDatabases:()=>{calls.push('settings');if(options.settingsFailure)throw new Error('Invalid private settings.');return {shared:'owner-shared',enterprise:'owner-enterprise'};},
    connectorUrl:url=>url.replace('owner','connector'),log:()=>{},error:message=>failures.push(message),
    d1Json:()=>{calls.push('seeded D1');return options.noCompanies?[]:companies;},
    cloudflare:args=>{
      calls.push(args.join(' '));
      if(args[0]==='d1')return JSON.stringify(options.noD1?[]:[{uuid:target.d1DatabaseId,name:'learn-mcp-step-20-auth'}]);
      if(args[0]==='kv')return JSON.stringify([{id:target.kvNamespaceId,title:'learn-mcp-step-20-tenant'}]);
      assert.equal(args[0],'hyperdrive');
      const tier=args[2]===target.hyperdriveSharedId?'shared':'enterprise';
      return JSON.stringify({origin:{host:target.neonHost,database:tier==='shared'?'neondb':'stockroom_enterprise',
        user:'learn_mcp_step_20_connector'},caching:{disabled:!(options.cachingEnabled&&tier==='enterprise')}});
    },
    withClient:async(url,run)=>{
      const tier=url.endsWith('shared')?'shared':'enterprise';
      let tenant='';
      return run({query:async(sql,params=[])=>{
        queries.push({tier,sql,url});
        let rows;
        if(/^(BEGIN READ ONLY|COMMIT|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)/.test(sql)) rows=[];
        else if(sql==='SET LOCAL ROLE learn_mcp_step_20_owner' || sql==='SET LOCAL row_security = on') rows=[];
        else if(sql.includes('session_user AS login')) rows=[{db:tier==='shared'?'neondb':'stockroom_enterprise',
          login:'neondb_owner',effective_role:'learn_mcp_step_20_owner',readonly:true,restricted:true,...options.identity}];
        else if(sql.includes('row_security_active')) {
          assert.deepEqual([...params[0]].sort(),[...tables].sort());
          rows=[{active:!options.rlsDisabled}];
        }
        else if(sql.includes('SELECT filename,checksum')) rows=ledger.map((r,i)=>({...r,checksum:options.badChecksum&&tier==='enterprise'&&i===19?'bad':r.checksum}));
        else if(sql.includes('SELECT current_user AS name')) rows=[{...flags,name:'learn_mcp_step_20_connector',rolcanlogin:true,rolbypassrls:!!options.bypass}];
        else if(sql.startsWith('WITH RECURSIVE'))rows=options.memberships??[approved];
        else if(sql.includes("WHERE rolname='learn_mcp_step_20_outbox'"))rows=[{...flags}];
        else if(sql.includes('SELECT current_database()'))rows=[{name:tier==='shared'?'neondb':'stockroom_enterprise'}];
        else if(sql.includes("set_config('app.tenant_id'")) {tenant=params[0]??(sql.includes("'demo'")?'demo':'');rows=[];}
        else if(sql.includes('FROM pg_class c JOIN pg_namespace'))rows=tables.map(name=>({name}));
        else if(sql.includes('SELECT relrowsecurity,relforcerowsecurity'))rows=[{relrowsecurity:true,relforcerowsecurity:!options.rlsDisabled}];
        else if(sql==='SELECT org_id FROM sales.orders')rows=Array.from({length:options.shortSales?1:11},()=>({org_id:`test-${tier}`}));
        else if(sql.startsWith('SELECT document_id,embedding_model'))rows=documents.map(document_id=>({document_id,embedding_model:'@cf/baai/bge-m3'}));
        else if(sql.includes('FROM sales.policy_passages GROUP BY'))rows=documents.map(document_id=>({document_id,n:1}));
        else if(sql.includes('count(*)::integer AS n FROM')) {
          let n=0;
          if(sql.includes('FROM sales.products') && tenant)n=options.missingVectors&&sql.includes('description_embedding IS NOT NULL')?0:2;
          if(sql==='SELECT count(*)::integer AS n FROM sales.orders'&&tenant==='demo')n=options.emptySentinel?0:3;
          if(options.leak&&sql.includes('WHERE org_id=$1'))n=1;
          rows=[{n}];
        } else throw new Error(`Unexpected fixture SQL: ${sql}`);
        return {rows};
      }});
    }};
  return {deps,queries,calls,failures};
}

test('resource checks reject different binding IDs while preserving recorded targets',async()=>{
  const f=await fixture();
  const target=f.deps.targets();
  const cases=[
    ['D1',c=>{c.d1_databases[0].database_id='ffffffff-ffff-ffff-ffff-ffffffffffff';}],
    ['KV',c=>{c.kv_namespaces[0].id='f'.repeat(32);}],
    ['shared Hyperdrive',c=>{c.hyperdrive[0].id='f'.repeat(32);}],
    ['enterprise Hyperdrive',c=>{c.hyperdrive[1].id='f'.repeat(32);}],
  ];
  assert.doesNotThrow(()=>validateResourceConfig(f.deps.config,target,target.cloudflareAccountId));
  for(const [name,mutate] of cases){
    const config=structuredClone(f.deps.config);mutate(config);
    assert.throws(()=>validateResourceConfig(config,target,target.cloudflareAccountId),{code:'ERR_ASSERTION'},name);
  }
});

test('resource checks reject placeholders and Step 19 reuse even when config and targets agree',async()=>{
  const f=await fixture();
  const fields=['d1DatabaseId','kvNamespaceId','hyperdriveSharedId','hyperdriveEnterpriseId','neonBranchId','neonHost'];
  function matchingConfig(target){
    const config=structuredClone(f.deps.config);
    config.d1_databases[0].database_id=target.d1DatabaseId;
    config.kv_namespaces[0].id=target.kvNamespaceId;
    config.hyperdrive[0].id=target.hyperdriveSharedId;
    config.hyperdrive[1].id=target.hyperdriveEnterpriseId;
    return config;
  }
  for(const field of fields){
    const old={...recordedTargets,[field]:parentTargets[field]};
    assert.throws(()=>validateResourceConfig(matchingConfig(old),old,old.cloudflareAccountId),/Step 19 resource forbidden/,field);
    const pending={...recordedTargets,[field]:`PENDING_STEP_20_${field}`};
    assert.throws(()=>validateResourceConfig(matchingConfig(pending),pending,pending.cloudflareAccountId),{code:'ERR_ASSERTION'},field);
  }
  for(const field of fields.slice(0,4)){
    const zero={...recordedTargets,[field]:field==='d1DatabaseId'?'00000000-0000-0000-0000-000000000000':'0'.repeat(32)};
    assert.throws(()=>validateResourceConfig(matchingConfig(zero),zero,zero.cloudflareAccountId),/Placeholder resource IDs are forbidden/,field);
  }
  assert.doesNotThrow(()=>validateResourceConfig(f.deps.config,recordedTargets,recordedTargets.cloudflareAccountId),
    'Sharing the account/project and retaining the documented clone parent must remain allowed.');
});

test('pre-deploy passes without any seeded D1 users/companies and checks both databases',async()=>{
  const f=await fixture({noCompanies:true});
  const result=await runRemoteChecks('pre-deploy',f.deps);
  assert.equal(result.passed,true,f.failures.join('\n'));
  assert.equal(result.stage,'pre-deploy');
  assert.ok(!f.calls.includes('seeded D1'));
  assert.equal(result.results.filter(r=>r.check==='migration ledger').length,2);
  assert.equal(result.results.filter(r=>r.check==='forced RLS').length,2);
  assert.ok(!f.queries.some(q=>/embedding|SELECT org_id FROM sales.orders/.test(q.sql)));
  assert.ok(f.queries.filter(q=>q.sql.startsWith('BEGIN')).every(q=>q.sql==='BEGIN READ ONLY'));
});

for(const [name,options] of [
  ['changed twentieth migration checksum',{badChecksum:true}],
  ['enterprise Hyperdrive caching enabled',{cachingEnabled:true}],
  ['elevated connector privileges',{bypass:true}],
  ['disabled forced RLS',{rlsDisabled:true}],
  ['extra direct role membership',{memberships:[approved,{...approved,role:'unapproved_role'}]}],
  ['extra indirect role membership',{memberships:[approved,{...approved,member:approved.role,role:'unapproved_role'}]}],
])test(`pre-deploy FAILS for ${name}`,async()=>{
  const f=await fixture(options);
  assert.equal((await runRemoteChecks('pre-deploy',f.deps)).passed,false);
  assert.ok(f.failures.length>0);
});

for(const [name,options] of [
  ['wrong account',{accountFailure:true}],['invalid private settings',{settingsFailure:true}],['missing remote D1',{noD1:true}],
])test(`pre-deploy refuses ${name} before a receipt is available`,async()=>{
  const f=await fixture(options);
  await assert.rejects(runRemoteChecks('pre-deploy',f.deps));
});

async function ownerCheck(options={}) {
  const f=await fixture(options);
  const result=await runRemoteChecks('post-seed',{...f.deps,ownerPostSeed:true,
    connectorUrl:()=>{throw Error('Connector password must not be used');}});
  return {...f,result};
}

test('masked PostSeed uses only owner logins and restricted read-only transactions',async()=>{
  const f=await ownerCheck();
  assert.ok(f.result.passed,f.failures.join('\n'));
  assert.equal(f.result.results.length,10);
  for(const tier of ['shared','enterprise']){
    const queries=f.queries.filter(q=>q.tier===tier);
    assert.ok(queries.every(q=>q.url==='owner-'+tier));
    const sql=queries.map(q=>q.sql);
    assert.deepEqual(sql.slice(0,3),['BEGIN READ ONLY','SET LOCAL ROLE learn_mcp_step_20_owner','SET LOCAL row_security = on']);
    assert.match(sql[3],/session_user AS login/);
    assert.match(sql[4],/row_security_active/);
    assert.equal(sql.at(-1),'COMMIT');
    assert.ok(sql.every(s=>/^(BEGIN READ ONLY|SET LOCAL |SELECT |SAVEPOINT |RELEASE SAVEPOINT |COMMIT)/.test(s)));
    assert.deepEqual(f.result.results.filter(r=>r.tier===tier).map(r=>r.check),
      ['seeded D1 tenant','seeded Neon tenant','foreign sentinels','embeddings','restricted owner session']);
  }
  assert.throws(()=>validateReceiptStage(f.result),/pre-deploy receipt/);
});

test('owner checks stop before tenant queries if identity, read-only or RLS guards fail',async()=>{
  for(const opts of [{identity:{db:'wrong'}},{identity:{effective_role:'neondb_owner'}},
      {identity:{restricted:false}},{identity:{readonly:false}},{rlsDisabled:true}]){
    const f=await ownerCheck(opts);
    assert.equal(f.result.passed,false);
    assert.ok(!f.queries.some(q=>q.sql.includes('FROM sales.') || q.sql.includes('set_config')));
  }
});

test('owner checks still fail on missing seed data, isolation leaks or incomplete vectors',async()=>{
  for(const key of ['noCompanies','shortSales','leak','emptySentinel','missingVectors'])
    assert.equal((await ownerCheck({[key]:true})).result.passed,false,key);
});

test('post-seed runs all seeded checks independently and cannot authorize deployment',async()=>{
  const f=await fixture();
  const result=await runRemoteChecks('post-seed',f.deps);
  assert.equal(result.passed,true,f.failures.join('\n'));
  assert.ok(f.calls.includes('seeded D1'));
  for(const name of ['seeded D1 tenant','seeded Neon tenant','foreign sentinels','embeddings'])
    assert.equal(result.results.filter(r=>r.check===name).length,2);
  assert.ok(!f.queries.some(q=>/schema_migrations|pg_auth_members|pg_class/.test(q.sql)));
  assert.throws(()=>validateReceiptStage(result),/pre-deploy receipt/);
});

for(const [name,options] of [
  ['missing companies',{noCompanies:true}],['missing sales rows',{shortSales:true}],
  ['tenant leak',{leak:true}],['empty isolation sentinel',{emptySentinel:true}],['missing embeddings',{missingVectors:true}],
])test(`post-seed FAILS for ${name}`,async()=>{
  const f=await fixture(options);
  assert.equal((await runRemoteChecks('post-seed',f.deps)).passed,false);
});

test('exact role allowlist accepts only the approved, non-administrative grant',()=>{
  assert.doesNotThrow(()=>validateMemberships([approved]));
  for(const rows of [[],[{...approved,role:'wrong_role'}],[{...approved,admin_option:true}],
    [approved,{...approved,role:'extra_role'}],[approved,{...approved,member:approved.role,role:'indirect_role'}]])
    assert.throws(()=>validateMemberships(rows),/exactly the approved outbox membership/);
});

test('real PostgreSQL role traversal rejects extra direct AND indirect grants',async()=>{
  const db=await PGlite.create();
  try {
    await db.exec(`CREATE ROLE learn_mcp_step_20_connector NOINHERIT;
      CREATE ROLE learn_mcp_step_20_outbox NOLOGIN NOINHERIT;
      CREATE ROLE unapproved_role;
      GRANT learn_mcp_step_20_outbox TO learn_mcp_step_20_connector;
      SET ROLE learn_mcp_step_20_connector;`);
    validateMemberships((await db.query(MEMBERSHIP_SQL)).rows);
    await db.exec(`RESET ROLE; GRANT unapproved_role TO learn_mcp_step_20_connector; SET ROLE learn_mcp_step_20_connector;`);
    const direct=(await db.query(MEMBERSHIP_SQL)).rows;
    assert.throws(()=>validateMemberships(direct),/exactly the approved/);
    await db.exec(`RESET ROLE; REVOKE unapproved_role FROM learn_mcp_step_20_connector;
      GRANT unapproved_role TO learn_mcp_step_20_outbox; SET ROLE learn_mcp_step_20_connector;`);
    const indirect=(await db.query(MEMBERSHIP_SQL)).rows;
    assert.throws(()=>validateMemberships(indirect),/exactly the approved/);
  } finally {await db.close();}
});

test('only a fresh successful pre-deploy result satisfies receipt stage checks',()=>{
  const now=Date.now(),valid={stage:'pre-deploy',passed:true,checkedAt:now};
  assert.doesNotThrow(()=>validateReceiptStage(valid,now));
  for(const evidence of [{}, {...valid,passed:false},{...valid,stage:'post-seed'},
    {...valid,checkedAt:now-86400001},{...valid,checkedAt:now+1},{...valid,checkedAt:null}])
    assert.throws(()=>validateReceiptStage(evidence,now));
});

test('pre-deploy command writes its receipt only after every check passes (memory storage)',async()=>{
  const f=await fixture(),events=[];
  const storage={rm:async path=>events.push(['remove',path]),mkdir:async()=>{},
    writeFile:async(path,text)=>events.push(['write',path,JSON.parse(text)])};
  assert.equal(await runPreDeploy({dependencies:()=>f.deps,storage,log:()=>{},error:()=>{}}),true);
  assert.deepEqual(events.map(e=>e[0]),['remove','write']);
  validateReceiptStage(events[1][2]);
  for(const options of [{memberships:[approved,{...approved,role:'extra_role'}]},{settingsFailure:true}]) {
    events.length=0;
    const bad=await fixture(options);
    try {assert.equal(await runPreDeploy({dependencies:()=>bad.deps,storage,log:()=>{},error:()=>{}}),false);}
    catch(error) {assert.match(error.message,/private settings/);}
    assert.deepEqual(events.map(e=>e[0]),['remove'],'A failed check must invalidate old evidence and never write a replacement.');
  }
});
