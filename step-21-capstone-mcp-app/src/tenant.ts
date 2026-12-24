import { AsyncLocalStorage } from "node:async_hooks";

export type TenantEnvelope = { orgId: string; userId: string; requestId: string };
export type TenantContext = TenantEnvelope & {
  role: "manager" | "staff";
  tokenExpiresAt?: number;
};

export const tenantContext = new AsyncLocalStorage<TenantContext>();

export function tenant(): TenantContext {
  const current = tenantContext.getStore();
  if (!current) throw new Error("Verified tenant context is required.");
  return current;
}

export async function resolveTenant(db: D1Database, userId: string, orgId: string): Promise<TenantContext | null> {
  const row = await db.prepare(
    'SELECT role FROM member WHERE userId = ? AND organizationId = ?'
  ).bind(userId, orgId).first<{ role: string }>();
  if (row?.role !== 'staff' && row?.role !== 'manager') return null;
  return { orgId, userId, role: row.role, requestId: crypto.randomUUID() };
}

export function tenantKey(ctx: Pick<TenantEnvelope, "orgId">, ...parts: string[]): string {
  return ["org", ...[ctx.orgId, ...parts].map(encodeURIComponent)].join(":");
}

export function tenantObjectName(ctx: Pick<TenantEnvelope, "orgId" | "userId">): string {
  return tenantKey(ctx, "user", ctx.userId);
}
