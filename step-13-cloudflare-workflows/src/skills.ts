import type { McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension, skillEntry, type SkillSource } from "@modelcontextprotocol/server/ext/skills";
import monthlyReview from "./skills/v1/monthly-sales-review/SKILL.md";
import companyTemplate from "./skills/v1/company-playbook/SKILL.md";
import { readPlaybook, type Playbook } from "./playbook";
import { tenant, tenantKey, type TenantContext } from "./tenant";

export const monthlySkillUri = "skill://stockroom/v1/monthly-sales-review/SKILL.md";

function companyBase(ctx: TenantContext): string {
  // Reuse the existing tenant namespace. URI text never selects the tenant.
  return `skill://companies/${encodeURIComponent(tenantKey(ctx))}/v1`;
}

function companyUri(ctx: TenantContext): string {
  return `${companyBase(ctx)}/company-playbook/SKILL.md`;
}

export function renderCompanyPlaybook(data: Playbook): string {
  // JSON escapes embedded newlines. Escaping Markdown/HTML delimiters and
  // quoting EVERY line prevents a company value from closing the data block.
  const json = JSON.stringify(data, null, 2).replace(/[<>&`\u2028\u2029]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const quoted = ["> ```json", ...json.split("\n").map(line => `> ${line}`), "> ```"].join("\n");
  return companyTemplate.replace(/\r\n/g, "\n").replace("{{COMPANY_DATA}}", () => quoted);
}

const sharedEntry = () => skillEntry("stockroom/v1/monthly-sales-review", { "SKILL.md": monthlyReview });
async function companyContent(ctx: TenantContext) {
  const text = renderCompanyPlaybook(await readPlaybook(ctx));
  const entry = await skillEntry("company-playbook", { "SKILL.md": text }, { baseUri: companyBase(ctx) });
  return { text, entry };
}

const source: SkillSource = {
  async list({ cursor }) {
    const ctx = tenant();
    if (cursor !== undefined) return { skills: [] };
    return { skills: [await sharedEntry(), (await companyContent(ctx)).entry] };
  },
  async get(uri) {
    const ctx = tenant();
    if (uri === monthlySkillUri) return sharedEntry();
    if (uri === companyUri(ctx)) return (await companyContent(ctx)).entry;
    return undefined;
  },
  async read(uri) {
    const ctx = tenant();
    if (uri === monthlySkillUri) return { text: monthlyReview, mimeType: "text/markdown" };
    if (uri === companyUri(ctx)) return { text: (await companyContent(ctx)).text, mimeType: "text/markdown" };
    return undefined;
  },
};

// The SDK owns protocol handlers and resource routing. Request context owns
// authorization. Nothing caller-specific is kept in this module between calls.
export function registerSkills(server: McpServer): void {
  const skills = new SkillsExtension({ source, strict: true, cacheHint: { ttlMs: 0, cacheScope: "private" } });
  skills.attach(server);
}
