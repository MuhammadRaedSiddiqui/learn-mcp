import { writeLimit } from "./user-state";
import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { diagnostic } from './observability';
import { createAuth } from "./auth";
import { forTenant } from "./postgres";
import { tenant, tenantKey, resolveTenant, type TenantContext } from "./tenant";
import { playbookInput, savePlaybook } from "./playbook";

const noInput = z.strictObject({});
const emailInput = z.strictObject({ email: z.email().max(254).trim().toLowerCase() });
const settingsSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).describe("Three uppercase currency letters, such as USD."),
  fiscalYearStart: z.number().int().min(1).max(12).describe("Fiscal year start month, 1 for January through 12 for December."),
  salesThreshold: z.number().min(0).max(9_999_999_999.99).multipleOf(0.01),
});
const defaultSettings = { currency: "USD", fiscalYearStart: 1, salesThreshold: 0 };
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const change = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

function failure(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

function result<T extends Record<string, unknown>>(structuredContent: T, text: string) {
  return { structuredContent, content: [{ type: "text" as const, text: `${text}\n${JSON.stringify(structuredContent)}` }] };
}

export async function adminAction<T>(perform: (ctx: TenantContext) => Promise<T>, write = true) {
  const ctx = tenant();
  if (ctx.role !== "admin") return failure("403 Forbidden: this action requires a current company admin.");
  // Independent of token scopes and the role captured at request entry.
  const current = await resolveTenant(env.AUTH_DB, ctx.userId, ctx.orgId);
  if (!current || current.role !== 'admin' || current.binding !== ctx.binding) return failure('403 Forbidden: a current database admin membership is required.');
  return perform(current);
}

function adapter() {
  return createAuth({ database: env.AUTH_DB, secret: env.BETTER_AUTH_SECRET, baseURL: env.BETTER_AUTH_URL }).$context
    .then((context) => context.adapter);
}

async function memberByEmail(ctx: TenantContext, email: string) {
  return env.AUTH_DB.prepare(`
    SELECT m.id, m.userId, m.role
    FROM member m JOIN "user" u ON u.id = m.userId
    WHERE m.organizationId = ? AND lower(u.email) = ?
  `).bind(ctx.orgId, email).first<{ id: string; userId: string; role: string }>();
}

export function registerCompanyTools(server: McpServer) {
  server.registerTool("update_company_playbook", {
    description: "Replace the signed-in company's saved sales targets, product terms and sign-off steps as plain data. Current company admins only. Requires an explicit user request to replace these settings. Limits: targets 2,000, terms 4,000, sign-off steps 2,000 characters. Changes require fresh client skill approval. Do not retry an uncertain write without checking the current playbook.",
    inputSchema: playbookInput,
    outputSchema: z.object({ saved: z.literal(true), revision: z.string().regex(/^\d+$/) }),
    annotations: { ...change, destructiveHint: true, idempotentHint: false },
  }, async (data) => adminAction(async (ctx) => {
    const revision = await savePlaybook(ctx, data).catch(() => null);
    if (revision === null) return failure("Unable to confirm the playbook update. Check the current playbook before retrying.");
    return result({ saved: true as const, revision }, "Company playbook saved. Refresh its skill entry before loading it again.");
  }));

  server.registerTool("list_my_companies", {
    description: "List your current company memberships. To work in another company, reconnect and select that company.",
    inputSchema: noInput,
    outputSchema: z.object({
      companies: z.array(z.object({ name: z.string(), role: z.string(), current: z.boolean() })),
      instructions: z.string(),
    }),
    annotations: read,
  }, async () => {
    const ctx = tenant();
    const { results } = await env.AUTH_DB.prepare(`
      SELECT o.id, o.name, m.role FROM member m
      JOIN organization o ON o.id = m.organizationId JOIN tenants t ON t.org_id = o.id
      WHERE m.userId = ? ORDER BY o.name, o.slug
    `).bind(ctx.userId).all<{ id: string; name: string; role: string }>();
    const companies = results.map(({ id, name, role }) => ({ name, role, current: id === ctx.orgId }));
    const instructions = "To work in another company, reconnect and select it during sign-in.";
    return result({ companies, instructions }, instructions);
  });

  server.registerTool("list_company_members", {
    description: "List the current company's members and roles. Company admins only.",
    inputSchema: noInput,
    outputSchema: z.object({ members: z.array(z.object({ userId: z.string(), role: z.string() })) }),
    annotations: read,
  }, async () => adminAction(async (ctx) => {
    const { results } = await env.AUTH_DB.prepare('SELECT "userId", role FROM member WHERE "organizationId" = ? ORDER BY "userId"')
      .bind(ctx.orgId).all<{ userId: string; role: string }>();
    return result({ members: results }, `Found ${results.length} company members.`);
  }, false));

  server.registerTool("get_company_settings", {
    description: "Read company preferences: currency, fiscal year start and saved salesThreshold. This is separate from the event alert threshold set by configure_sales_threshold.",
    inputSchema: noInput,
    outputSchema: settingsSchema,
    annotations: read,
  }, async () => {
    const ctx = tenant();
    const key = tenantKey(ctx, "settings");
    const cached = settingsSchema.safeParse(await env.TENANT_KV.get(key, "json").catch(() => null));
    if (cached.success) return result(cached.data, "Company settings.");

    const settings = await forTenant(ctx, async (client, orgId) => {
      const { rows: [row] } = await client.query(`
        SELECT currency, fiscal_year_start AS "fiscalYearStart", sales_threshold::float8 AS "salesThreshold"
        FROM sales.company_settings WHERE org_id = $1
      `, [orgId]);
      return settingsSchema.parse(row ?? defaultSettings);
    }).catch(() => null);
    if (!settings) return failure("Company settings are unavailable. Retry shortly.");
    await env.TENANT_KV.put(key, JSON.stringify(settings), { expirationTtl: 60 }).catch(() => {
      diagnostic('settings.cache','Error',ctx);
    });
    return result(settings, "Company settings.");
  });

  server.registerTool("update_company_settings", {
    description: "Replace company currency, fiscal year start and saved salesThreshold preferences. Company admins only. This threshold is separate from the event alert threshold; use configure_sales_threshold for alerts.",
    inputSchema: settingsSchema,
    outputSchema: settingsSchema,
    annotations: { ...change, destructiveHint: true, idempotentHint: true },
  }, async (settings) => adminAction(async (ctx) => {
    const saved = await forTenant(ctx, async (client, orgId) => {
      await client.query(`
        INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
          fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold
      `, [orgId, settings.currency, settings.fiscalYearStart, settings.salesThreshold]);
      return true;
    }, "write").catch(() => false);
    if (!saved) return failure("Unable to confirm the settings update. Check the current settings before retrying.");
    try {
      await env.TENANT_KV.delete(tenantKey(ctx, "settings"));
    } catch {
      diagnostic('settings.cache','Error',ctx);
      return result(settings, "Settings saved. Cached reads may take up to a minute to refresh.");
    }
    return result(settings, "Company settings saved.");
  }));

  server.registerTool("invite_member", {
    description: "Create a member invitation for an email address in the signed-in company. Company admins only. Share the link privately with the invitee.",
    inputSchema: emailInput,
    outputSchema: z.object({ inviteUrl: z.url() }),
    annotations: { ...change, idempotentHint: false },
  }, async ({ email }) => adminAction(async (ctx) => {
    if (await memberByEmail(ctx, email)) return failure("This email already belongs to a member of this company.");
    const { id } = await (await adapter()).create<{ id: string }>({
      model: "invitation",
      data: {
        email, organizationId: ctx.orgId, inviterId: ctx.userId, role: "member", status: "pending",
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000), createdAt: new Date(),
      },
    });
    const inviteUrl = new URL("/accept-invitation", env.BETTER_AUTH_URL);
    inviteUrl.searchParams.set("id", id);
    return result({ inviteUrl: inviteUrl.href }, "Invitation created. Share the link privately.");
  }));

  server.registerTool("remove_member", {
    description: "Remove a member by email from the signed-in company. Company admins only.",
    inputSchema: emailInput,
    outputSchema: z.object({ removed: z.literal(true) }),
    annotations: { ...change, destructiveHint: true, idempotentHint: true },
  }, async ({ email }) => adminAction(async (ctx) => {
    const target = await memberByEmail(ctx, email);
    if (!target) return failure("Member not found in your company.");
    if (target.userId === ctx.userId) return failure("403 Forbidden: ask another company admin to remove your membership.");
    await (await adapter()).delete({ model: "member", where: [
      { field: "id", value: target.id }, { field: "organizationId", value: ctx.orgId },
    ] });
    return result({ removed: true as const }, "Member removed from this company.");
  }));
}
