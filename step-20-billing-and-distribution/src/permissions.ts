import { requireScopes } from '@modelcontextprotocol/server';

// A scope authorizes an operation, never a company or a role. The company and
// live role still come from the verified identity and D1 membership lookup.
export const toolScopes = {
  get_my_plan:'company:read', upgrade_plan:'company:admin',
  get_sales_overview:'sales:read', compare_sales_periods:'sales:read', get_sales_forecast:'sales:read',
  get_product_performance:'sales:read', list_my_imports:'imports:read',
  describe_schema: 'sales:read', answer_business_question: 'sales:read',
  compare_designs: 'sales:read', list_orders: 'sales:read', get_sales_summary: 'sales:read',
  get_order: 'sales:read', open_order_form: 'sales:read', create_order: 'orders:write',
  add_to_draft: 'orders:write', view_draft: 'sales:read', clear_draft: 'orders:write', submit_draft: 'orders:write',
  list_my_companies: 'company:read', get_company_settings: 'company:read',
  list_company_members: 'company:admin', update_company_settings: 'company:admin',
  update_company_playbook: 'company:admin', invite_member: 'company:admin', remove_member: 'company:admin',
  search_sales_policy: 'policy:read', find_products: 'sales:read', add_policy_document: 'policy:write',
  bulk_import_orders: 'imports:write', get_import_status: 'imports:read',
  generate_sales_report: 'reports:write', start_sales_report: 'reports:write',
  get_report_status: 'reports:read', approve_report: 'reports:approve',
  list_recent_events: 'events:read', configure_sales_threshold: 'company:admin', event_test_subscriber: 'events:manage',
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
  if (method === 'tasks/get') return 'reports:read';
  if (method === 'tasks/update' || method === 'tasks/cancel') return 'reports:write';
  if (method === 'events/subscribe' || method === 'events/unsubscribe') return 'events:manage';
  if (method.startsWith('events/')) return 'events:read';
  if (method === 'resources/read' && typeof name === 'string' && name.startsWith('ui://')) return name === 'ui://stockroom/usage.html' ? 'company:read' : name === 'ui://stockroom/task-status.html' ? 'reports:read' : 'sales:read';
  if (method === 'skills/list' || method === 'skills/get' || method === 'skills/read' || method === 'resources/read') return 'policy:read';
  return null;
}

export async function missingOperationScope(method: string, name: unknown, scope: string): Promise<string | null> {
  const required = operationScope(method, name);
  if (!required) return null;
  // requireScopes only compares exact scope strings. It does not authenticate
  // tokens, verify membership, authorize tenant routing, or check admin roles.
  // The adapter intentionally passes no actual token to this pure comparison.
  const extra = name === 'list_my_imports' ? ['sales:read'] : [];
  const challenge = await requireScopes('mcp:tools', required, ...extra)({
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
