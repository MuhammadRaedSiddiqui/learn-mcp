import { AsyncLocalStorage } from "node:async_hooks";

export type Identity = { userId: string; orgId: string; role: "member" | "admin" };
export const identityContext = new AsyncLocalStorage<Identity>();

export function identity(): Identity {
  const current = identityContext.getStore();
  if (!current) throw new Error("Verified identity is required.");
  return current;
}

export function notePrefix(): string {
  const { orgId, userId } = identity();
  return `org:${orgId}:user:${userId}:note:`;
}

export async function membership(db: D1Database, userId: string, orgId: string): Promise<Identity | null> {
  const row = await db.prepare('SELECT role FROM member WHERE "userId" = ? AND "organizationId" = ?')
    .bind(userId, orgId).first<{ role: string }>();
  if (!row || (row.role !== "member" && row.role !== "admin")) return null;
  return { userId, orgId, role: row.role };
}
