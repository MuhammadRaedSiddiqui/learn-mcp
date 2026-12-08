import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, companyClaim, userClaim } from "./auth";
import { identity, identityContext, membership } from "./identity";
import { authPage } from "./pages";

import { registerSalesTools } from "./sales-tools";

function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "0.1.0" });
  registerSalesTools(server, env.DATABASE_URL);

  server.registerTool("list_company_members", {
    description: "List the current company's members and roles. Only a current company admin may call this read-only tool; members receive a 403 Forbidden error.",
    inputSchema: z.object({}),
    outputSchema: z.object({ members: z.array(z.object({ userId: z.string(), role: z.string() })) }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => {
    const { userId, orgId } = identity();
    const current = await membership(env.AUTH_DB, userId, orgId);
    if (current?.role !== "admin") return {
      isError: true, content: [{ type: "text", text: "403 Forbidden: only a current company admin may list company members." }],
    };
    const { results } = await env.AUTH_DB.prepare('SELECT "userId", role FROM member WHERE "organizationId" = ? ORDER BY "userId"')
      .bind(orgId).all<{ userId: string; role: string }>();
    return { structuredContent: { members: results }, content: [{ type: "text", text: `Found ${results.length} company members.` }] };
  });
  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp", legacy: "stateless", corsOptions: false });

export default {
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
        const current = await membership(env.AUTH_DB, userId, orgId);
        if (!current) return new Response("403 Forbidden: company membership is required.", { status: 403 });
        return identityContext.run(current, () => handler(verifiedRequest, env, ctx));
      }, { resource: `${origin}/mcp`, requiredScopes: ["mcp:tools"] })(request);
    } else if (path.startsWith("/api/auth/") || path.startsWith("/.well-known/")) {
      response = await auth.handler(request);
    } else if (["/sign-in", "/consent", "/select-company"].includes(path) && request.method === "GET") {
      response = authPage(path);
    } else response = new Response("Not found", { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    if (requestOrigin) { headers.set("Access-Control-Allow-Origin", requestOrigin); headers.set("Vary", "Origin"); }
    headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;

