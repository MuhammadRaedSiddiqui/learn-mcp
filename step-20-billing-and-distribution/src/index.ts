import { registerBilling } from './billing-tools';
import { webhook, checkout, paid } from './stripe';
import { listed } from './billing';
export { CompanyUsage } from './billing';
import { registerDashboard } from './dashboard-tools';
import { McpServer, readRequestBody } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, companyClaim, userClaim } from "./auth";
import { resolveTenant, tenantContext, tenantObjectName } from "./tenant";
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
import { MCP_SCOPES, validAccessClaims, missingOperationScope, scopeDenied } from './permissions';
import { observeConfirmationAttempt, operationContext, verifyRequestState, type Operation } from './confirmation';
import { secureRegistrations } from './tool-security';
import { observeTool, identifyTool, diagnostic } from './observability';

function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-20", version: "0.1.0" }, {
    maxToolInputElements: 5000, requestState: { verify: verifyRequestState },
  });
  secureRegistrations(server);
  server.server.registerCapabilities({ extensions: { [TASK_EXTENSION]: {} } });
  registerBilling(server);
  registerSalesTools(server);
  registerDashboard(server);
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

const handler = createMcpHandler(createServer, { route: "/mcp", legacy: "stateless", corsOptions: false, onerror: () => diagnostic('protocol','ProtocolError') });

const implementation = {
  async queue(batch, _env, _ctx) {
    try{if(batch.queue.endsWith('-events'))await consumeEvents(batch);else await consumeQueue(batch);}
    catch{diagnostic('queue.failure','Error');throw new Error('Queue processing failed.');}
  },
  async scheduled(_controller,_env,ctx) {ctx.waitUntil(dispatchOutbox());},
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = new URL(env.BETTER_AUTH_URL).origin;
    const url = new URL(request.url);
    const path = url.pathname;
    // Exact origins prevent browser requests from untrusted sites. OAuth
    // redirect destinations are validated independently by Better Auth.
    const requestOrigin = request.headers.get("Origin");
    const allowed = [origin, "http://localhost:6274", "http://127.0.0.1:6274"];
    // A navigation may carry a foreign or opaque Origin. Never grant it CORS access.
    const billingNavigation = request.method === 'GET' && !listed() &&
      (path === '/billing' || path === '/billing/return' || (path === '/sign-in' && url.search === '?billing=1')) &&
      (!request.headers.has('Sec-Fetch-Mode') || request.headers.get('Sec-Fetch-Mode') === 'navigate');
    const trustedOrigin = requestOrigin !== null && allowed.includes(requestOrigin);
    if ((requestOrigin && !trustedOrigin && !billingNavigation) ||
        (path === '/billing' && request.method === 'POST' && requestOrigin !== origin)) {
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
    if (path === '/billing' && !listed()) {
      const session = await auth().api.getSession({headers:request.headers});
      if (!session) return Response.redirect(origin+'/sign-in?billing=1',303);
      const org = session.session.activeOrganizationId;
      const actor = org && await resolveTenant(env.AUTH_DB,session.user.id,org);
      if (!actor || actor.role !== 'admin') return new Response('Sign in as a company admin.',{status:403});
      if (request.method === 'GET') {
        const company = await env.AUTH_DB.prepare('SELECT name FROM organization WHERE id=?').bind(org).first<string>('name');
        const label = (company ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
        response = new Response(`<!doctype html><title>Stockroom</title><h1>Test subscription for ${label}</h1>
          <p>Continue to Stripe to pay outside chat. Use test cards only.</p>
          <form method="post"><button name="plan" value="pro">Pro · $19/month</button>
          <button name="plan" value="team">Team · $59/month</button></form>`,
          {headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});
      } else if (request.method === 'POST' && requestOrigin === origin) {
        try {
          const plan = paid.parse((await request.formData()).get('plan'));
          response = Response.redirect(await checkout(actor,plan),303);
        } catch { response = new Response('Checkout unavailable. Check for an existing subscription or pending session.',{status:409}); }
      } else return new Response('Forbidden',{status:403});
    } else if (path === '/billing/return' && !listed()) {
      response = new Response('Return to Stockroom and check get_my_plan. Only a verified payment notification changes access.');
    } else if (path === "/mcp") {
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
        const requestId = identifyTool(userId,orgId);
        const current = await resolveTenant(env.AUTH_DB, userId, orgId);
        if (!current) return new Response("403 Forbidden: company membership is required.", { status: 403 });
        if(requestId)current.requestId=requestId;
        current.tokenExpiresAt = claims.exp as number;
        const callerState = env.USER_STATE.getByName(tenantObjectName(current));
        const rate = await callerState.consumeCall();
        if (!rate.allowed) return new Response('429 Per-user request limit reached. Retry after the stated delay.', { status: 429,
          headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } });
        if (env.MCP_RATE_LIMIT) {
          try {
            const native = await env.MCP_RATE_LIMIT.limit({ key: tenantObjectName(current) });
            if (!native.success) return new Response('429 Per-user request limit reached.', { status: 429, headers: { 'Retry-After':'60', 'Cache-Control':'no-store' } });
          } catch { /* The strict Durable Object counter above remains authoritative. */ }
        }
        let operation: Operation = { method: verifiedRequest.method, name: '', arguments: {} };
        if (verifiedRequest.method === 'POST') {
          let rpc: { method?: unknown; params?: { name?: unknown } };
          try { rpc = await verifiedRequest.clone().json(); }
          catch { return new Response('400 Invalid JSON-RPC request.', { status: 400 }); }
          // Reject batch arrays rather than letting one member bypass the
          // operation-specific gate. HTTP headers never select permissions.
          if (!rpc || Array.isArray(rpc) || typeof rpc.method !== 'string') return new Response('400 One JSON-RPC request is required.', { status: 400 });
          const params = rpc.params as { name?: unknown; uri?: unknown } | undefined;
          const rawArguments = rpc.method === 'tools/call' ? (rpc.params as { arguments?: unknown })?.arguments :
            Object.fromEntries(Object.entries(rpc.params ?? {}).filter(([key]) => !['_meta','inputResponses','requestState'].includes(key)));
          operation = { method: rpc.method, name: typeof params?.name === 'string' ? params.name : rpc.method,
            arguments: rawArguments && typeof rawArguments === 'object' && !Array.isArray(rawArguments) ? rawArguments as Record<string, unknown> : {} };
          if (rpc.method === 'tools/call') observeConfirmationAttempt(operation, rpc.params ?? {});
          const missing = await missingOperationScope(rpc.method, params?.name ?? params?.uri, claims.scope as string);
          if (missing) {
            if (rpc.method === 'tools/call' && /^[a-z_]{1,80}$/.test(operation.name)) await callerState.recordAudit({ id: crypto.randomUUID(), userId,
              tool: operation.name, time: new Date().toISOString(), result: 'denied' });
            return scopeDenied(origin, missing);
          }
          if (rpc.method === 'tools/call' && /^[a-z_]{1,80}$/.test(operation.name)) {
            operation.auditId = crypto.randomUUID();
            await callerState.recordAudit({ id:operation.auditId, userId, tool:operation.name, time:new Date().toISOString(), result:'started' });
          }
        }
        const finishAudit = async (response: Response) => {
          if (operation.auditId) {
            let outcome: 'success'|'error'|'input_required' = response.ok ? 'success' : 'error';
            try {
              const body = await response.clone().json<{error?:unknown;result?:{isError?:boolean;resultType?:string}}>();
              if (body.error || body.result?.isError) outcome = 'error';
              else if (body.result?.resultType === 'input_required') outcome = 'input_required';
            } catch { /* Streaming responses retain the guard's durable outcome. */ }
            await callerState.recordAudit({ id:operation.auditId, userId, tool:operation.name, time:new Date().toISOString(), result:outcome });
          }
          return response;
        };
        return tenantContext.run(current, () => operationContext.run(operation, async () => {
          // The Tasks extension (tasks/get, tasks/update, tasks/cancel) is
          // answered here because the installed SDK has no tasks/* handler.
          // Auth and tenant checks above already apply; the shim reuses them.
          const tasksResponse = await maybeHandleTaskMethod(verifiedRequest);
          if (tasksResponse) return finishAudit(tasksResponse);
          const eventsResponse = await maybeHandleEventMethod(verifiedRequest);
          if(eventsResponse)return finishAudit(eventsResponse);
          const compatibilityRequest=verifiedRequest.clone();
          return finishAudit(await eventDiscoveryCompatibility(compatibilityRequest,await handler(verifiedRequest, env, ctx)));
        }));
      }, {
        resource: `${origin}/mcp`, requiredScopes: ["mcp:tools"],
        // Ask clients to obtain explicit consent for refresh access and this
        // app's tool permissions. This hint does not grant or require them:
        // narrow tokens still face the operation-specific scope checks above.
        challengeScopes: ["offline_access", ...MCP_SCOPES],
      })(request);
    } else if(path.startsWith('/events/test-callback/')) {
      response=await testCallback(request);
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
    // Preserve the form's same-origin POST Origin without sending a referrer to Stripe.
    headers.set("Referrer-Policy", path === '/billing' && request.method === 'GET' ? 'same-origin' : 'no-referrer');
    if (trustedOrigin) { headers.set("Access-Control-Allow-Origin", requestOrigin); headers.set("Vary", "Origin"); }
    headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;

export default {
  ...implementation,
  async fetch(request:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
    // Stripe signs bytes, so this route must precede all protocol body parsing.
    if (new URL(request.url).pathname === '/stripe') return webhook(request,env);
    const started=performance.now();
    const isMcp=new URL(request.url).pathname==='/mcp';
    let toolCall=request.headers.get('Mcp-Method')==='tools/call', name:unknown=request.headers.get('Mcp-Name');
    if(request.method==='POST'){
      let body:Awaited<ReturnType<typeof readRequestBody>>;
      try{body=await readRequestBody(request,131072);}
      catch(error){
        if(isMcp)return observeTool(name,async()=>{throw error;},started);
        diagnostic('protocol','ProtocolError');return new Response('Invalid request body',{status:400});
      }
      if(body.tooLarge){
        const reject=async()=>new Response('413 Request body exceeds 131,072 bytes.',{status:413,headers:{'Cache-Control':'no-store'}});
        return isMcp?observeTool(name,reject,started):reject();
      }
      try{
        const rpc=JSON.parse(body.text);
        if(typeof rpc?.method==='string'){toolCall=rpc.method==='tools/call';name=toolCall?rpc.params?.name:undefined;}
      }catch{/* Existing handler reports malformed JSON. */}
      request=new Request(request.url,{method:request.method,headers:request.headers,body:body.text,redirect:request.redirect});
    }
    const run=()=>implementation.fetch(request,env,ctx);
    return isMcp&&toolCall?observeTool(name,run,started):run();
  },
} satisfies ExportedHandler<Env>;


export { UserState } from "./user-state";
export { GenerateSalesReport } from './report-workflow';
export { CompanyEvents } from './company-events';
