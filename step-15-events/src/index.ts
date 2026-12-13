import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, companyClaim, userClaim } from "./auth";
import { resolveTenant, tenantContext } from "./tenant";
import { authPage } from "./pages";
import { registerCompanyTools } from "./company-tools";
import { registerSalesTools } from "./sales-tools";
import { registerRetrievalTools } from "./retrieval-tools";
import { registerWidgets } from "./widgets";
import { registerDraftTools } from "./draft-tools";
import { registerSkills } from "./skills";
import { registerImportTools } from './import-tools';
import { consumeQueue } from './imports';
import { registerReportTools } from './report-tools';
import { maybeHandleTaskMethod, TASK_EXTENSION } from './tasks';
import { registerEventTools,maybeHandleEventMethod,eventDiscoveryCompatibility } from './events';
import { consumeEvents,dispatchOutbox } from './company-events';
import {registerEventTestSubscriber,testCallback} from './event-test-subscriber';

function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-15", version: "0.1.0" });
  server.server.registerCapabilities({ extensions: { [TASK_EXTENSION]: {} } });
  registerSalesTools(server);
  registerDraftTools(server);
  registerCompanyTools(server);
  registerRetrievalTools(server);
  registerWidgets(server);
  registerSkills(server);
  registerImportTools(server);
  registerReportTools(server);
  registerEventTools(server);
  registerEventTestSubscriber(server);
  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp", legacy: "stateless", corsOptions: false });

export default {
  async queue(batch, _env, _ctx) { if(batch.queue==='learn-mcp-step-15-events')await consumeEvents(batch);else await consumeQueue(batch); },
  async scheduled(_controller,_env,ctx) {ctx.waitUntil(dispatchOutbox());},
  async fetch(request, env, ctx) {
    const origin = new URL(env.BETTER_AUTH_URL).origin;
    const url = new URL(request.url);
    const path = url.pathname;
    // Exact origins prevent browser requests from untrusted sites. OAuth
    // redirect destinations are validated independently by Better Auth.
    const requestOrigin = request.headers.get("Origin");
    const allowed = [origin, "http://localhost:6274", "http://127.0.0.1:6274"];
    if (requestOrigin && !allowed.includes(requestOrigin)) return new Response("403 Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": requestOrigin ?? origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
      "Access-Control-Expose-Headers": "WWW-Authenticate",
      Vary: "Origin",
    } });
    const auth = createAuth({ database: env.AUTH_DB, secret: env.BETTER_AUTH_SECRET, baseURL: origin });
    let response: Response;
    if (path === "/mcp") {
      response = await requireMcpAuth(auth, async (verifiedRequest, claims) => {
        const orgId = claims[companyClaim];
        const userId = claims[userClaim];
        // The installed verifier checks signature and azp, but does not require
        // RFC 9068's access-token type. Reject session/ID JWTs explicitly.
        let accessTokenType: unknown;
        try {
          const encoded = verifiedRequest.headers.get("Authorization")!.split(" ")[1].split(".")[0];
          accessTokenType = (JSON.parse(atob(encoded.replace(/-/g, "+").replace(/_/g, "/"))) as { typ?: unknown }).typ;
        } catch { /* An invalid type is refused below. */ }
        if (accessTokenType !== "at+jwt" || typeof orgId !== "string" || typeof userId !== "string" || !orgId || !userId || /:/.test(orgId + userId)) {
          return new Response("401 Invalid token identity", { status: 401, headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`,
          } });
        }
        const current = await resolveTenant(env.AUTH_DB, userId, orgId);
        if (!current) return new Response("403 Forbidden: company membership is required.", { status: 403 });
        return tenantContext.run(current, async () => {
          // The Tasks extension (tasks/get, tasks/update, tasks/cancel) is
          // answered here because the installed SDK has no tasks/* handler.
          // Auth and tenant checks above already apply; the shim reuses them.
          const tasksResponse = await maybeHandleTaskMethod(verifiedRequest);
          if (tasksResponse) return tasksResponse;
          const eventsResponse = await maybeHandleEventMethod(verifiedRequest);
          if(eventsResponse)return eventsResponse;
          const compatibilityRequest=verifiedRequest.clone();
          return eventDiscoveryCompatibility(compatibilityRequest,await handler(verifiedRequest, env, ctx));
        });
      }, { resource: `${origin}/mcp`, requiredScopes: ["mcp:tools"] })(request);
    } else if(path.startsWith('/events/test-callback/')) {
      response=await testCallback(request);
    } else if (path.startsWith("/api/auth/") || path.startsWith("/.well-known/")) {
      response = await auth.handler(request);
    } else if (["/sign-in", "/consent", "/select-company", "/accept-invitation"].includes(path) && request.method === "GET") {
      const session = path === "/accept-invitation" ? await auth.api.getSession({ headers: request.headers }) : null;
      response = path === "/accept-invitation" && !session?.user
        ? Response.redirect(new URL("/sign-in?invite=" + encodeURIComponent(url.searchParams.get("id") ?? ""), origin), 303)
        : authPage(path);
    } else response = new Response("Not found", { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    if (requestOrigin) { headers.set("Access-Control-Allow-Origin", requestOrigin); headers.set("Vary", "Origin"); }
    headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;


export { UserState } from "./user-state";
export { GenerateSalesReport } from './report-workflow';
export { CompanyEvents } from './company-events';
