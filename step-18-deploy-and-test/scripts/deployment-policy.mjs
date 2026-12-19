import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const MEMBERSHIP_SQL = `WITH RECURSIVE reachable(oid) AS (
  SELECT oid FROM pg_roles WHERE rolname=current_user
  UNION SELECT m.roleid FROM pg_auth_members m JOIN reachable r ON m.member=r.oid
) SELECT member.rolname AS member, granted.rolname AS role, m.admin_option
  FROM pg_auth_members m JOIN reachable r ON r.oid=m.member
  JOIN pg_roles member ON member.oid=m.member JOIN pg_roles granted ON granted.oid=m.roleid`;

export function validateMemberships(rows) {
  // Include reachable grants so an extra role granted TO outbox also fails.
  const actual = rows.map(r => ({member:r.member, role:r.role, admin_option:r.admin_option}))
    .sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(actual, [{member:'learn_mcp_step_18_connector', role:'learn_mcp_step_18_outbox', admin_option:false}],
    'Connector must have exactly the approved outbox membership, without admin option or additional direct/indirect grants.');
}

export function validateResourceConfig(config, target, accountId) {
  assert.equal(config.account_id,accountId,'Cloudflare account must match.');
  assert.equal(target.cloudflareAccountId,accountId);
  assert.equal(config.name,target.workerName);
  assert.equal(config.vars.BETTER_AUTH_URL,target.workerOrigin);
  assert.deepEqual(config.d1_databases.map(d => [d.binding,d.database_name,d.database_id]),
    [['AUTH_DB',target.workerName+'-auth',target.d1DatabaseId]]);
  assert.deepEqual(config.kv_namespaces.map(k => [k.binding,k.id]),[['TENANT_KV',target.kvNamespaceId]]);
  assert.deepEqual(config.hyperdrive.map(h => [h.binding,h.id]),
    [['HYPERDRIVE',target.hyperdriveSharedId],['HYPERDRIVE_ENTERPRISE',target.hyperdriveEnterpriseId]]);
  assert.match(target.d1DatabaseId,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  for (const id of [target.d1DatabaseId,target.kvNamespaceId,target.hyperdriveSharedId,target.hyperdriveEnterpriseId]) {
    assert.ok(!/^0+$/.test(id.replaceAll('-','')),'Placeholder resource IDs are forbidden.');
  }
  for (const id of [target.kvNamespaceId,target.hyperdriveSharedId,target.hyperdriveEnterpriseId]) assert.match(id,/^[a-f0-9]{32}$/);
  assert.match(target.neonBranchId,/^br-[a-z0-9-]+$/);
  assert.match(target.neonHost,/^[a-z0-9.-]+\.neon\.tech$/);
  // Public parent metadata only. Matching config/targets must not permit reuse
  // of a prior step's resources. Shared account/project IDs are intentional.
  const parent = JSON.parse(readFileSync(new URL('../../step-17-testing-and-observability/resource-targets.json', import.meta.url), 'utf8'));
  const fields = ['d1DatabaseId','kvNamespaceId','hyperdriveSharedId','hyperdriveEnterpriseId','neonBranchId','neonHost'];
  const priorResources = new Set(fields.map(field => parent[field]));
  for (const field of fields) {
    assert.doesNotMatch(target[field], /pending|placeholder/i, `Placeholder target forbidden: ${field}`);
    assert.ok(!priorResources.has(target[field]), `Step 17 resource forbidden: ${field}`);
  }
  assert.equal(target.neonParentBranchId,parent.neonBranchId,'Only the documented clone parent may reference the Step 17 branch.');
  assert.doesNotMatch(target.neonHost, /-pooler(?=\.)/i, 'Neon target must be a direct host.');
}

export function validateReceiptStage(evidence, now = Date.now()) {
  assert.equal(evidence.stage,'pre-deploy','Deployment requires a pre-deploy receipt; post-seed results cannot authorize deployment.');
  assert.equal(evidence.passed,true,'All pre-deploy checks must pass.');
  assert.ok(Number.isFinite(evidence.checkedAt) && evidence.checkedAt <= now && now-evidence.checkedAt <= 24*60*60*1000,
    'Deployment requires a valid pre-deploy receipt from the past 24 hours.');
}
