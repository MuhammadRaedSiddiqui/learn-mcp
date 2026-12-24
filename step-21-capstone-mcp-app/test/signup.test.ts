import {env,exports} from 'cloudflare:workers';
import {it,expect} from 'vitest';
import {setupAuth} from './fixtures';

it('creates two separate manager organizations and finds both with the staging lookup',async()=>{
  await setupAuth();
  const emails=['one@example.test','two@example.test'];
  const origin='http://localhost:8787';
  for(const email of emails){
    const result=await exports.default.fetch(new Request(origin+'/api/auth/sign-up/email',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'198.51.100.88'},
      body:JSON.stringify({name:email.split('@')[0],email,password:crypto.randomUUID()}),
    }));
    expect(result.status).toBe(200);
  }
  const {results}=await env.AUTH_DB.prepare(`SELECT u.email,o.id AS org_id,o.name,m.role FROM "user" u
    JOIN member m ON m."userId"=u.id JOIN organization o ON o.id=m."organizationId"
    WHERE u.email IN (?,?)`).bind(...emails).all();
  expect(results).toHaveLength(2);
  expect(new Set(results.map(r=>r.org_id)).size).toBe(2);
  expect(results.every(r=>r.name==='Personal company' && r.role==='manager')).toBe(true);
});
