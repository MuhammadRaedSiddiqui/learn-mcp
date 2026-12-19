import { z } from "zod";
import { forTenant } from "./postgres";
import type { TenantContext } from "./tenant";

// Match the already approved database limits; identity never comes from input.
export const playbookInput = z.strictObject({
  salesTargets: z.string().min(1).max(2000).describe("Sales targets as company data, at most 2,000 characters."),
  productTerms: z.string().min(1).max(4000).describe("Product terms as company data, at most 4,000 characters."),
  signOffSteps: z.string().min(1).max(2000).describe("Sign-off steps as company data, at most 2,000 characters."),
});
export const playbookData = playbookInput.extend({ revision: z.string().regex(/^\d+$/) });
export type Playbook = z.infer<typeof playbookData>;

export async function readPlaybook(ctx: TenantContext): Promise<Playbook> {
  return forTenant(ctx, async (client, orgId) => {
    const { rows: [row] } = await client.query(`
      SELECT sales_targets AS "salesTargets", product_terms AS "productTerms",
        sign_off_steps AS "signOffSteps", revision::text AS revision
      FROM sales.company_playbook_settings WHERE org_id = $1
    `, [orgId]);
    return playbookData.parse(row ?? {
      salesTargets: "No company sales targets saved.",
      productTerms: "No company product terms saved.",
      signOffSteps: "No company sign-off steps saved.",
      revision: "0",
    });
  }).catch(() => { throw new Error("Company playbook unavailable. Retry shortly."); });
}

export async function savePlaybook(ctx: TenantContext, data: z.infer<typeof playbookInput>): Promise<string> {
  return forTenant(ctx, async (client, orgId) => {
    const { rows: [row] } = await client.query(`
      INSERT INTO sales.company_playbook_settings (org_id, sales_targets, product_terms, sign_off_steps)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (org_id) DO UPDATE SET sales_targets = EXCLUDED.sales_targets,
        product_terms = EXCLUDED.product_terms, sign_off_steps = EXCLUDED.sign_off_steps,
        revision = sales.company_playbook_settings.revision + 1, updated_at = now()
      RETURNING revision::text AS revision
    `, [orgId, data.salesTargets, data.productTerms, data.signOffSteps]);
    return playbookData.shape.revision.parse(row.revision);
  }, "write");
}
