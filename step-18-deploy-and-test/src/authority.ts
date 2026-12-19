import { env } from 'cloudflare:workers';
import { resolveTenant, type TenantContext } from './tenant';

export class AuthorityRefused extends Error {
  constructor() { super('Current membership, role or tenant route no longer permits this action.'); }
}
export async function requireAuthority(ctx: TenantContext, role: 'member'|'admin' = 'member'): Promise<TenantContext> {
  const current = await resolveTenant(env.AUTH_DB, ctx.userId, ctx.orgId);
  if (!current || current.binding !== ctx.binding || role === 'admin' && current.role !== 'admin') throw new AuthorityRefused();
  return { ...current, requestId: ctx.requestId, tokenExpiresAt: ctx.tokenExpiresAt };
}
