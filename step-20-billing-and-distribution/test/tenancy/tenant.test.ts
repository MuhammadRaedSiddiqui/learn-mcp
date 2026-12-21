import { expect, it } from "vitest";
import { tenant, tenantContext, tenantKey, tenantObjectName, type TenantContext, type TenantEnvelope } from "../../src/tenant";

const envelope: TenantEnvelope = { orgId: "a:stock", userId: "u:one", requestId: "request-a" };
const ctx: TenantContext = { ...envelope, role: "member", tier: "shared", binding: "HYPERDRIVE" };

it("builds company, cache and object names with unambiguous segments", () => {
  expect(tenantKey(ctx, "settings")).toBe("org:a%3Astock:settings");
  expect(tenantObjectName(ctx)).toBe("org:a%3Astock:user:u%3Aone");
  expect(tenantKey(ctx, "notes:a")).not.toBe(tenantKey(ctx, "notes", "a"));
  expect(tenantKey({ orgId: "a%3Astock" }, "settings")).not.toBe(tenantKey(ctx, "settings"));
  expect(tenantObjectName({ ...ctx, orgId: "b" })).not.toBe(tenantObjectName(ctx));
});

it("keeps the envelope in its own async request", async () => {
  const other = { ...ctx, orgId: "b", requestId: "request-b" };
  const run = (value: TenantContext) => tenantContext.run(value, async () => {
    await Promise.resolve();
    const { orgId, userId, requestId } = tenant();
    return { orgId, userId, requestId } satisfies TenantEnvelope;
  });
  expect(await Promise.all([run(ctx), run(other)])).toEqual([envelope, { ...envelope, orgId: "b", requestId: "request-b" }]);
  expect(() => tenant()).toThrow("Verified tenant context");
});
