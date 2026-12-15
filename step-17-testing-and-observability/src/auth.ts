import { betterAuth, APIError } from "better-auth";
import type { BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { mcp } from "@better-auth/mcp";
import { createAuthMiddleware } from "better-auth/api";
import { isAllowedRedirectUri } from "./redirect-policy";
import { MCP_SCOPES } from './permissions';
import { diagnostic } from './observability';

export const companyClaim = "https://learn-mcp.example/claims/org_id";
export const userClaim = "https://learn-mcp.example/claims/user_id";

function requireRole(role: string): void {
  if (role !== "admin" && role !== "member") throw new APIError("BAD_REQUEST", { message: "Role must be member or admin." });
}

export function createAuth(settings: {
  database: BetterAuthOptions["database"];
  secret: string;
  baseURL: string;
}) {
  const origin = new URL(settings.baseURL).origin;
  const resource = `${origin}/mcp`;
  return betterAuth({
    // Library messages/args may contain credentials or email addresses.
    logger: { log: () => diagnostic('auth','AuthenticationError') },
    database: settings.database,
    secret: settings.secret,
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    // Shared D1 counters survive Worker requests and isolate restarts.
    rateLimit: {
      enabled: true, storage: "database", window: 60, max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        "/oauth2/register": { window: 60, max: 10 },
      },
    },
    disabledPaths: ["/token"],
    advanced: {
      database: { generateId: "uuid" },
      // Cloudflare sets/replaces this on deployed requests. It is used only
      // for rate-limit/session IP tracking, never authentication or roles.
      // Local tests supply it explicitly; do not trust X-Forwarded-For.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        const creating = ["/oauth2/register", "/oauth2/create-client", "/admin/oauth2/create-client"].includes(context.path);
        const updating = ["/oauth2/update-client", "/admin/oauth2/update-client"].includes(context.path);
        if (!creating && !updating) return;
        const metadata = updating ? context.body?.update : context.body;
        const redirects: unknown = metadata?.redirect_uris;
        const logoutRedirects: unknown = metadata?.post_logout_redirect_uris;
        const validList = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(isAllowedRedirectUri);
        // The authorization redirect callback alone does not validate DCR.
        // Enforce the policy before registration or client metadata updates.
        if (((creating || redirects !== undefined) && !validList(redirects)) ||
            (logoutRedirects !== undefined && !validList(logoutRedirects))) {
          throw new APIError("BAD_REQUEST", {
            error: "invalid_client_metadata",
            error_description: "Redirect URIs must be an allowed ChatGPT callback or an HTTP loopback MCP Inspector callback.",
          });
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            if (!context) throw new Error("Session creation requires auth context.");
            const adapter = context.context.adapter;
            let member = await adapter.findOne<{ organizationId: string }>({
              model: "member", where: [{ field: "userId", value: session.userId }],
            });
            if (!member) {
              // Stable IDs make concurrent first sign-ins converge on one company.
              const id = session.userId;
              try {
                await adapter.create({ model: "organization", data: {
                  id, name: "Personal company", slug: `personal-${id}`, createdAt: new Date(),
                }, forceAllowId: true });
                await adapter.create({ model: "member", data: {
                  id, organizationId: id, userId: session.userId, role: "admin", createdAt: new Date(),
                }, forceAllowId: true });
              } catch (error) {
                member = await adapter.findOne<{ organizationId: string }>({
                  model: "member", where: [{ field: "userId", value: session.userId }],
                });
                if (!member) throw error;
              }
              member ??= { organizationId: id };
            }
            return { data: { ...session, activeOrganizationId: member.organizationId } };
          },
        },
      },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization({
        creatorRole: "admin", roles: { admin: adminAc, member: memberAc },
        requireEmailVerificationOnInvitation: true,
        organizationHooks: {
          beforeAddMember: async ({ member }) => { requireRole(member.role); },
          beforeUpdateMemberRole: async ({ newRole }) => { requireRole(newRole); },
          beforeCreateInvitation: async ({ invitation }) => { requireRole(invitation.role); },
        },
      }),
      mcp({
        resource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        // OAuth-only: Better Auth adds the UserInfo audience for openid grants.
        // MCP tokens in this step must target this resource alone.
        scopes: ["offline_access", ...MCP_SCOPES],
        accessTokenExpiresIn: 300,
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: ["offline_access", ...MCP_SCOPES],
        clientRegistrationRequirePKCE: true,
        // Tighten the library's match; never turn a default rejection into
        // an acceptance. The same policy also applies to previously saved clients.
        validateRedirectUri: (uri, _registered, defaultResult) => defaultResult && isAllowedRedirectUri(uri),
        refreshTokenReuseInterval: 0,
        postLogin: {
          page: "/select-company",
          shouldRedirect: async ({ session, headers, isContinuation }): Promise<boolean> => {
            // The selected session company must still be a current membership.
            const auth = createAuth(settings);
            const orgs: { id: string }[] = await auth.api.listOrganizations({ headers });
            return !orgs.some((org) => org.id === session.activeOrganizationId) || (!isContinuation && orgs.length > 1);
          },
          consentReferenceId: ({ session }) => {
            if (typeof session.activeOrganizationId !== "string" || !session.activeOrganizationId) {
              throw new APIError("FORBIDDEN", { message: "Select a company before connecting." });
            }
            return session.activeOrganizationId;
          },
        },
        customAccessTokenClaims: ({ user, referenceId }) => {
          if (!user || !referenceId) throw new APIError("FORBIDDEN", { message: "User and company are required." });
          // These are signed claims. Role is deliberately read from D1 at call time.
          return { [companyClaim]: referenceId, [userClaim]: user.id };
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
