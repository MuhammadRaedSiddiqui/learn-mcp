import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { apiClient, localTarget, run } from '../scripts/rotate-connector.mjs';

const t = JSON.parse(readFileSync(new URL('../resource-targets.json',import.meta.url),'utf8'));
const ids = [t.hyperdriveSharedId,t.hyperdriveEnterpriseId];
const dbs = ['neondb','stockroom_enterprise'];
const role = 'learn_mcp_step_20_connector';
const rand = () => randomBytes(24).toString('hex');

function fixture() {
  const input = {apiKey:rand(),connector:'npg_'+rand().slice(0,12)};
  const events = [], logs = [], sql = [], updates = [];
  const origins = ids.map((id,i)=>({id,name:'config'+i,caching:{disabled:true},
    origin:{scheme:'postgres',host:t.neonHost,port:5432,user:role,database:dbs[i]}}));
  const opts = {account:t.cloudflareAccountId};
  class Client {
    constructor(config) { this.c = config; }
    on() {}
    async connect() {
      const {host,user,database,password,ssl} = this.c;
      assert.ok(host === t.neonHost && ssl.rejectUnauthorized);
      assert.equal(this.c.connectionTimeoutMillis,60000);
      assert.ok(user === role && password === input.connector);
      events.push(user+' '+database);
      const failure=opts.connectErrors?.shift();
      if (failure) throw failure;
    }
    async query(statement) {
      sql.push(statement);
      if (opts.failStep && statement.startsWith(opts.failStep)) throw opts.error;
      if (statement==='COMMIT') return {command:opts.commit ?? 'COMMIT'};
      if (statement.startsWith('SELECT current_database')) return {rows:[{db:this.c.database,username:this.c.user}]};
      if (statement.includes('AS restricted')) return {rows:[{restricted:!opts.admin}]};
      if (statement.includes('WITH RECURSIVE')) return {rows:[{member:role,role:'learn_mcp_step_20_outbox',admin_option:!!opts.adminGrant}]};
      if (statement.includes('AS allowed')) {
        const names='customers products categories orders order_items company_settings company_playbook_settings imports import_rows report_runs report_pages reports policy_documents policy_passages event_settings event_outbox event_threshold_months'.split(' ');
        const rows=names.map((name,i)=>({name:'sales.'+name,secure:true,allowed:i<3?'':i<5?'I':i<12?'IU':i<14?'IUD':i<16?'IU':'I'}));
        rows.push({name:'staging.flat_sales',secure:true,allowed:''});
        if(opts.badGrant) rows[0].allowed='D';
        if(opts.badRls) rows[0].secure=false;
        return {rows};
      }
    }
    async end() {}
  }
  const deps = {
    Client, log:s=>logs.push(s), sleep:async ms=>events.push('wait '+ms),
    verifyNeon:async()=>{ events.push('neon'); if (opts.neonFail) throw Error('wrong branch'); },
    read:async()=>{events.push('input');return input;},
    neonSend: async (url, request)=>{
      const base='https://console.neon.tech/api/v2/projects/shy-tree-03096015';
      const path=base+'/branches/br-twilight-rain-bihh0im5/roles/'+role;
      assert.equal(request.redirect,'error');
      assert.ok(request.headers.Authorization === 'Bearer '+input.apiKey);
      const info={branch_id:t.neonBranchId,name:role};
      const operation={id:'op-1',project_id:t.neonProjectId,branch_id:t.neonBranchId,status:'running'};
      if(url===path && request.method==='GET'){
        events.push('role');
        return Response.json({role:{...info,...opts.override}});
      }
      if(url===path+'/reset_password' && request.method==='POST'){
        events.push('reset');
        if(opts.lost) throw Error(input.apiKey);
        return Response.json({role:{...info,password:input.connector},operations:[operation]});
      }
      assert.equal(request.method,'GET');
      assert.equal(url,base+'/operations/op-1');
      events.push('poll');
      return Response.json({operation:{...operation,status:opts.status??'finished'}});
    },
    api:async()=>apiClient(rand(),async(url,request)=>{
      const base = 'https://api.cloudflare.com/client/v4/accounts/'+t.cloudflareAccountId;
      assert.equal(request.redirect,'error');
      if (url === base) return Response.json({success:true,result:{id:opts.account}});
      const i = ids.findIndex(id=>url===base+'/hyperdrive/configs/'+id);
      assert.ok(i>=0);
      events.push(request.method+i);
      if (request.method==='PUT') {
        updates.push(JSON.parse(request.body));
        if (opts.fail === i) return new Response(request.body,{status:403});
      }
      return Response.json({success:true,result:origins[i]});
    })
  };
  return {deps,opts,input,events,logs,sql,updates,origins};
}

test('check only uses two read-only sessions and never calls Cloudflare or needs an owner',async()=>{
  const f=fixture();
  delete f.input.apiKey;
  f.deps.api=()=>{throw Error('Cloudflare not allowed')};
  assert.ok(await run('check',f.deps));
  assert.deepEqual(f.events,['neon','input',...dbs.map(db=>role+' '+db)]);
  assert.equal(f.sql.filter(s=>s==='BEGIN READ ONLY').length,2);
  assert.ok(f.sql.every(s=>/^(BEGIN READ ONLY|SELECT|WITH RECURSIVE|COMMIT)/.test(s)));
  assert.ok(!f.logs.join('').includes(f.input.connector));
});

test('one transient cold connection retry before SQL, no duplicate change',async()=>{
  const f=fixture();
  f.opts.connectErrors=[Error('timeout expired')];
  assert.ok(await run('rotate',f.deps));
  assert.equal(f.events.filter(e=>e===role+' neondb').length,2);
  assert.equal(f.events.filter(e=>e==='wait 5000').length,1);
  assert.equal(f.events.filter(s=>s==='reset').length,1);
  assert.equal(f.updates.length,2);
});

test('two transient failures are inconclusive and stop before SQL',async()=>{
  const f=fixture();
  f.opts.connectErrors=Array(3).fill(Object.assign(Error(f.input.connector),{code:'ECONNRESET'}));
  assert.equal(await run('check',f.deps),false);
  assert.equal(f.opts.connectErrors.length,1);
  assert.equal(f.sql.length,0);
  assert.match(f.logs.at(-1),/connect.*ECONNRESET.*inconclusive/);
  assert.ok(!f.logs.join('').includes(f.input.connector));
});

test('password rejection is distinct from network failure and never retried',async()=>{
  for(const action of ['rotate','check']){
    const f=fixture();
    f.opts.connectErrors=[Object.assign(Error(f.input.connector),{code:'28P01'})];
    assert.equal(await run(action,f.deps),false);
    assert.match(f.logs.at(-1),/connect.*28P01 password rejected/);
    assert.ok(!f.events.includes('wait 5000') && !f.sql.length && !f.updates.length);
    assert.ok(!f.logs.join('').includes(f.input.connector));
  }
});

test('invalid role, lost POST or failed operation never replay reset or touch Hyperdrive',async()=>{
  for(const opts of [{override:{branch_id:'wrong'}},{lost:true},{status:'failed'}]){
    const f=fixture(); Object.assign(f.opts,opts);
    assert.equal(await run('rotate',f.deps),false);
    assert.equal(f.events.filter(x=>x==='reset').length,opts.override?0:1);
    assert.equal(f.updates.length,0);
    assert.equal(f.sql.length,0);
    assert.ok(!f.logs.join('').includes(f.input.apiKey));
  }
});

test('elevated role, changed grants, or missing RLS block Hyperdrive writes',async()=>{
  for(const key of ['admin','adminGrant','badGrant','badRls']){
    const f=fixture(); f.opts[key]=true;
    assert.equal(await run('rotate',f.deps),false);
    assert.match(f.logs.at(-1),/restricted grants/);
    assert.equal(f.updates.length,0);
  }
});

test('explicit rollback cannot trigger a Hyperdrive update',async()=>{
  const f=fixture();f.opts.commit='ROLLBACK';
  assert.equal(await run('rotate',f.deps),false);
  assert.equal(f.updates.length,0);
  assert.match(f.logs.at(-1),/server rollback.*Read-only check inconclusive/);
  assert.ok(f.logs.some(line=>line.includes('Neon password may have changed')));
});

test('local project, branch, endpoint, account and IDs are pinned',()=>{
  localTarget(t);
  for(const field of ['neonProjectId','neonBranchId','neonBranchName','neonComputeId','neonHost','cloudflareAccountId','hyperdriveSharedId','hyperdriveEnterpriseId'])
    assert.throws(()=>localTarget({...t,[field]:'wrong'}));
});

test('preflight verifies both configs without input or writes',async()=>{
  const f=fixture();
  assert.ok(await run('preflight',f.deps));
  assert.deepEqual(f.events,['neon','GET0','GET1']);
});

test('reject mismatches before reading passwords',async()=>{
  for (const change of [f=>f.opts.neonFail=true,f=>f.opts.account='wrong',f=>f.origins[0].id=ids[1],
    f=>f.origins[1].origin.database='other',f=>f.origins[1].origin.host='other',
    f=>f.origins[1].origin.user='wrong',f=>f.origins[0].caching.disabled=false]) {
    const f=fixture(); change(f);
    assert.equal(await run('rotate',f.deps),false);
    assert.ok(!f.events.includes('input') && !f.sql.length && !f.updates.length);
  }
});

test('reset once, wait, check both logins and grants before either PUT',async()=>{
  const f=fixture();
  assert.ok(await run('rotate',f.deps));
  assert.deepEqual(f.events,['neon','GET0','GET1','input','role','reset','wait 2000','poll',...dbs.map(d=>role+' '+d),'PUT0','GET0','PUT1','GET1']);
  assert.equal(f.sql.filter(s=>s==='BEGIN READ ONLY').length,2);
  assert.ok(!f.sql.some(s=>s.startsWith('ALTER')));
  for(const [i,body] of f.updates.entries()){
    const {password,...origin}=body.origin;
    assert.ok(password===f.input.connector);
    assert.deepEqual(origin,f.origins[i].origin);
    assert.equal(body.name,f.origins[i].name);
    assert.equal(body.caching.disabled,true);
  }
  for(const secret of Object.values(f.input)) assert.ok(![...f.logs,...f.sql].join('').includes(secret));
});

test('SQL and HTTP failures stop immediately without echoing secrets or retrying',async()=>{
  for(const stage of [-1,0,1]){
    const f=fixture();if(stage===-1){f.opts.failStep='SELECT';f.opts.error=Error(f.input.connector);} f.opts.fail=stage;
    assert.equal(await run('rotate',f.deps),false);
    assert.equal(f.updates.length,stage+1);
    assert.equal(f.events.filter(e=>e==='reset').length,1);
    assert.ok(!f.logs.join('').includes('SCRAM'));
    for(const secret of Object.values(f.input)) assert.ok(!f.logs.join('').includes(secret));
  }
});
