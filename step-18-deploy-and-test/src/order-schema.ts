import { z } from "zod";
const recordId = z.number().int().min(1).max(2_147_483_647);
const orderKey = z.strictObject({ orderedOn: z.iso.date(), orderId: recordId });
export const createInput = z.strictObject({
  customerId: recordId.describe("Existing customer ID."),
  orderedOn: z.iso.date().describe("Order date, YYYY-MM-DD."),
  items: z.array(z.strictObject({
    productId: recordId.describe("Existing product ID."),
    quantity: z.number().int().min(1).max(10_000).describe("Units of this product, 1–10,000."),
  })).min(1).max(25).describe("One to 25 lines, with each product listed once."),
}).refine(({ items }) => new Set(items.map(({ productId }) => productId)).size === items.length, {
  path: ["items"], error: "List each product once and combine its quantities.",
});
export const createOutput = orderKey.extend({ lineCount: z.number().int().positive() });

