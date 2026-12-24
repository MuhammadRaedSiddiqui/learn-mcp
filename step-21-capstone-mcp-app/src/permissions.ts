import { requireScopes } from '@modelcontextprotocol/server';

// A scope authorizes an operation, never a company or a role. The company and
// live role still come from the verified identity and D1 membership lookup.
export const toolScopes = {
  list_products: 'inventory:read',
  list_suppliers: 'inventory:read',
  get_stock: 'inventory:read',
  show_reorder: 'inventory:read',
  list_purchase_orders: 'inventory:read',
  get_purchase_order: 'inventory:read',
  get_inventory_kpis: 'inventory:read',
  save_draft_line: 'inventory:write',
  receive_purchase_order: 'inventory:write',
  adjust_stock: 'inventory:manage',
  create_purchase_order: 'inventory:manage',
  cancel_purchase_order: 'inventory:manage',
} as const;

export const MCP_SCOPES = ['mcp:tools', ...new Set(Object.values(toolScopes))];
const identity = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

// This is an additional claim-policy check AFTER Better Auth verifies the
// signature, issuer, audience and nbf. In particular, JWT verification alone
// does not require exp to exist, nor reject an audience array naming others.
export function validAccessClaims(claims: Record<string, unknown>, origin: string, org: unknown, user: unknown): boolean {
  const now = Math.floor(Date.now() / 1000);
  const audience = claims.aud;
  const onlyThisServer = audience === `${origin}/mcp` ||
    Array.isArray(audience) && audience.length === 1 && audience[0] === `${origin}/mcp`;
  return claims.iss === `${origin}/api/auth` && onlyThisServer &&
    typeof claims.exp === 'number' && Number.isSafeInteger(claims.exp) && claims.exp > now &&
    (claims.nbf === undefined || typeof claims.nbf === 'number' && Number.isFinite(claims.nbf) && claims.nbf <= now) &&
    identity(org) && identity(user) && claims.sub === user &&
    typeof claims.azp === 'string' && claims.azp.length > 0 && claims.azp.length <= 2048 &&
    typeof claims.scope === 'string' && claims.scope.length <= 2048;
}

export function operationScope(method: string, name?: unknown): string | null {
  if (method === 'tools/call') return typeof name === 'string' && Object.hasOwn(toolScopes, name)
    ? toolScopes[name as keyof typeof toolScopes] : null;
  if (method === 'resources/read' || method === 'prompts/get') return 'inventory:read';
  return null;
}

export async function missingOperationScope(method: string, name: unknown, scope: string): Promise<string | null> {
  const required = operationScope(method, name);
  if (!required) return null;
  // requireScopes only compares exact scope strings. It does not authenticate
  // tokens, verify membership, authorize tenant routing, or check manager roles.
  // The adapter intentionally passes no actual token to this pure comparison.
  const challenge = await requireScopes('mcp:tools', required)({
    request: { jsonrpc: '2.0', id: 1, method },
    authInfo: { token: '', clientId: 'verified-in-process', scopes: scope.split(/\s+/).filter(Boolean) },
  });
  return challenge ? challenge.scopes.join(' ') : null;
}

export function scopeDenied(origin: string, scope: string): Response {
  return new Response('403 Forbidden: this operation requires additional OAuth scopes. Reconnect and consent to the requested permissions.', {
    status: 403, headers: {
      'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", error="insufficient_scope", scope="${scope}"`,
      'Cache-Control': 'no-store',
    },
  });
}
