import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { applyMigrations, ownerRole, setTenant, transaction } from './database.mjs';
import { seedCompanies, seedSalesData } from './seed.mjs';

export async function checkThreeUserSeed() {
  const auth = new DatabaseSync(':memory:');
  const databases = {};
  const previous = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  try {
    for (const file of ['0001_auth.sql','0002_rate_limit.sql','0003_tenants.sql']) auth.exec(await readFile(`migrations/${file}`,'utf8'));
    const emails=['shared-admin@example.test','shared-member@example.test','enterprise-admin@example.test'];
    emails.forEach((email,index)=>auth.prepare('INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,0,0,0)').run(`seed-user-${index}`,'Test user',email));
    auth.exec("INSERT INTO organization(id,name,slug,createdAt) VALUES ('seed-user-0','Personal company','personal-seed-user-0',0); INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES ('personal','seed-user-0','seed-user-0','admin',0)");
    for (const tier of ['shared','enterprise']) {
      databases[tier]=await PGlite.create({extensions:{vector},onStderr:()=>true});
      await applyMigrations({query:(sql,values)=>databases[tier].query(sql,values)});
    }
    const query=sql=>/^\s*SELECT\b/i.test(sql)?auth.prepare(sql).all():auth.exec(sql);
    const writeSales=(org,spec)=>seedSalesData({query:(sql,values)=>databases[spec.tier].query(sql,values)},org,spec);
    const first=await seedCompanies(query,{},emails,writeSales);
    assert.deepEqual(await seedCompanies(query,{},emails,writeSales),first);
    assert.equal(first[0].orgId,'seed-user-0');
    assert.equal(query('SELECT * FROM member').length,3);
    assert.equal(query("SELECT * FROM member WHERE role='admin'").length,2);
    assert.equal(query("SELECT * FROM member WHERE userId='seed-user-1'").length,1);
    const routes=query('SELECT tier,database_binding FROM tenants ORDER BY tier DESC');
    assert.deepEqual(routes.map(r=>({...r})),[{tier:'shared',database_binding:'HYPERDRIVE'},{tier:'enterprise',database_binding:'HYPERDRIVE_ENTERPRISE'}]);
    for (const [index,tier] of ['shared','enterprise'].entries()) {
      const db=databases[tier], org=first[index].orgId;
      await transaction({query:(s,v)=>db.query(s,v)},async()=>{
        await db.query(`SET LOCAL ROLE ${ownerRole}`);
        await setTenant({query:(s,v)=>db.query(s,v)},org);
        assert.equal((await db.query('SELECT count(*)::integer AS n FROM sales.orders')).rows[0].n,3);
        assert.equal((await db.query('SELECT count(*)::integer AS n FROM sales.orders WHERE org_id=$1',[first[1-index].orgId])).rows[0].n,0);
      });
    }
    console.log('Three-user seed PASS: stable IDs, two admins, one shared member, correct routes, repeatable sales in both databases.');
  } finally {
    auth.close(); for (const db of Object.values(databases)) await db.close();
    if(previous===undefined)delete process.env.NEON_CONNECTOR_PASSWORD;else process.env.NEON_CONNECTOR_PASSWORD=previous;
  }
}
