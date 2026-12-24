import { identifyCaller, identifyOperation, observe } from './observability';
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, companyClaim, userClaim } from "./auth";
import { resolveTenant, tenantContext, tenantObjectName } from "./tenant";
import { authPage } from "./pages";
import { registerInventory } from './tools';
import { registerReferences } from './references';
import { verifyRequestState } from './confirmation';
import { MCP_SCOPES, validAccessClaims, missingOperationScope, operationScope, scopeDenied } from './permissions';

export { UserState } from './user-state';

function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-21", version: "0.1.0" }, {
    maxToolInputElements: 5000, requestState: { verify: verifyRequestState },
  });
  registerInventory(server);
  registerReferences(server);
  return server;
}

const handler = createMcpHandler(createServer, {
  route: "/mcp", legacy: "stateless", corsOptions: false,
  onerror: () => console.warn(JSON.stringify({ event: "protocol.error" })),
});

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = new URL(env.BETTER_AUTH_URL).origin;
    const url = new URL(request.url);
    const path = url.pathname;
    // Exact origins prevent browser requests from untrusted sites. OAuth
    // redirect destinations are validated independently by Better Auth.
    const requestOrigin = request.headers.get("Origin");
    const allowed = [origin, "http://localhost:6274", "http://127.0.0.1:6274"];
    const trustedOrigin = requestOrigin !== null && allowed.includes(requestOrigin);
    if (requestOrigin !== null && !trustedOrigin) {
      return new Response("403 Forbidden origin", { status: 403 });
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": requestOrigin ?? origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
      "Access-Control-Expose-Headers": "WWW-Authenticate",
      Vary: "Origin",
    } });
    // Static pages do not use the auth adapter. Avoid leaving its asynchronous
    // initialization unfinished when a navigation returns immediately.
    const auth = () => createAuth({ database: env.AUTH_DB, secret: env.BETTER_AUTH_SECRET, baseURL: origin });
    let response: Response;
    if (path === "/mcp") {
      response = await requireMcpAuth(auth(), async (verifiedRequest, claims) => {
        const orgId = claims[companyClaim];
        const userId = claims[userClaim];
        // The installed verifier checks signature and azp, but does not require
        // RFC 9068's access-token type. Reject session/ID JWTs explicitly.
        let accessTokenType: unknown;
        try {
          const encoded = verifiedRequest.headers.get("Authorization")!.split(" ")[1].split(".")[0];
          accessTokenType = (JSON.parse(atob(encoded.replace(/-/g, "+").replace(/_/g, "/"))) as { typ?: unknown }).typ;
        } catch { /* An invalid type is refused below. */ }
        if (accessTokenType !== "at+jwt" || !validAccessClaims(claims, origin, orgId, userId) || typeof orgId !== 'string' || typeof userId !== 'string') {
          return new Response("401 Invalid token identity", { status: 401, headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`,
          } });
        }
        const current = await resolveTenant(env.AUTH_DB, userId, orgId);
        if (!current) return new Response("403 Forbidden: company membership is required.", { status: 403 });
        await identifyCaller(current);
        try {
          const state = env.USER_STATE.getByName(tenantObjectName(current));
          const rate = await state.consume();
          if (!rate.allowed) return new Response('Request limit reached. Wait before retrying.', {
            status:429, headers:{'Retry-After':String(rate.retryAfter),'Cache-Control':'no-store'},
          });
        } catch {
          return new Response('Rate check unavailable. Retry shortly.', {
            status:503, headers:{'Retry-After':'5','Cache-Control':'no-store'},
          });
        }
        current.tokenExpiresAt = claims.exp as number;
        if (verifiedRequest.method === 'POST') {
          let rpc: { method?: unknown; params?: { name?: unknown } };
          try { rpc = await verifiedRequest.clone().json(); }
          catch { return new Response('400 Invalid JSON-RPC request.', { status: 400 }); }
          // Reject batch arrays rather than letting one member bypass the
          // operation-specific gate. HTTP headers never select permissions.
          if (!rpc || Array.isArray(rpc) || typeof rpc.method !== 'string') return new Response('400 One JSON-RPC request is required.', { status: 400 });
          const params = rpc.params as { name?: unknown; uri?: unknown } | undefined;
          const name = params?.name ?? params?.uri;
          identifyOperation(rpc.method,name);
          const scope = operationScope(rpc.method, name);
          if (rpc.method === 'tools/call' && !scope) {
            return new Response('Unknown tool. Refresh the tool list.', { status: 400 });
          }
          const missing = await missingOperationScope(rpc.method, name, claims.scope as string);
          if (missing) return scopeDenied(origin, missing);
          if (scope === 'inventory:manage' && current.role !== 'manager') {
            return new Response('Manager access required.', { status: 403 });
          }
        }
        return tenantContext.run(current, () => handler(verifiedRequest, env, ctx));
      }, {
        resource: `${origin}/mcp`, requiredScopes: ["mcp:tools"],
        // Ask clients to obtain explicit consent for refresh access and this
        // app's tool permissions. This hint does not grant or require them:
        // narrow tokens still face the operation-specific scope checks above.
        challengeScopes: ["offline_access", ...MCP_SCOPES],
      })(request);
    } else if (path.startsWith("/api/auth/") || path.startsWith("/.well-known/")) {
      response = await auth().handler(request);
    } else if (["/sign-in", "/consent", "/select-company", "/accept-invitation"].includes(path) && request.method === "GET") {
      const session = path === "/accept-invitation" ? await auth().api.getSession({ headers: request.headers }) : null;
      response = path === "/accept-invitation" && !session?.user
        ? Response.redirect(new URL("/sign-in?invite=" + encodeURIComponent(url.searchParams.get("id") ?? ""), origin), 303)
        : authPage(path);
    } else response = new Response("Not found", { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    if (trustedOrigin) { headers.set("Access-Control-Allow-Origin", requestOrigin); headers.set("Vary", "Origin"); }
    headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;

export default {
  fetch(request,env,ctx) {
    const run=()=>worker.fetch(request,env,ctx);
    return new URL(request.url).pathname==='/mcp' ? observe(run) : run();
  },
} satisfies ExportedHandler<Env>;
