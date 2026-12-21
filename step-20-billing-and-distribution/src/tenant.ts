import { AsyncLocalStorage } from "node:async_hooks";

export type TenantEnvelope = { orgId: string; userId: string; requestId: string };
export type TenantContext = TenantEnvelope & { billingVersion?: number; role: "member" | "admin"; tokenExpiresAt?: number } & (
  { tier: "shared"; binding: "HYPERDRIVE" } |
  { tier: "enterprise"; binding: "HYPERDRIVE_ENTERPRISE" }
);

export const tenantContext = new AsyncLocalStorage<TenantContext>();

export function tenant(): TenantContext {
  const current = tenantContext.getStore();
  if (!current) throw new Error("Verified tenant context is required.");
  return current;
}

export async function resolveTenant(db: D1Database, userId: string, orgId: string): Promise<TenantContext | null> {
  const row = await db.prepare(`
    SELECT m.role, t.tier, t.database_binding AS binding
    FROM member m JOIN tenants t ON t.org_id = m.organizationId
    WHERE m.userId = ? AND m.organizationId = ?
  `).bind(userId, orgId).first<{ role: string; tier: string; binding: string }>();
  if (row?.role === 'owner') row.role = 'admin';
  if (!row || (row.role !== "member" && row.role !== "admin")) return null;
  const ctx = { userId, orgId, role: row.role, requestId: crypto.randomUUID() } satisfies TenantEnvelope & { role: "member" | "admin" };
  if (row.tier === "shared" && row.binding === "HYPERDRIVE") return { ...ctx, tier: row.tier, binding: row.binding };
  if (row.tier === "enterprise" && row.binding === "HYPERDRIVE_ENTERPRISE") return { ...ctx, tier: row.tier, binding: row.binding };
  return null;
}

export function tenantKey(ctx: Pick<TenantEnvelope, "orgId">, ...parts: string[]): string {
  return ["org", ...[ctx.orgId, ...parts].map(encodeURIComponent)].join(":");
}

export function tenantObjectName(ctx: Pick<TenantEnvelope, "orgId" | "userId">): string {
  return tenantKey(ctx, "user", ctx.userId);
}
