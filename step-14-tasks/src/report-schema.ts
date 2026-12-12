import { z } from 'zod';

export const yearSchema = z.number().int().min(1900).max(9998);
export const monthsSchema = z.number().int().min(1).max(36);
export const reportParams = z.strictObject({
  orgId: z.string().min(1).max(200), userId: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200), runId: z.uuid(), months: monthsSchema.default(12),
});
export type ReportParams = z.infer<typeof reportParams>;
export const statusSchema = z.enum(['pending','running','waiting','publishing','done','expired','refused','failed','cancelled']);
export type ReportStatus = z.infer<typeof statusSchema>;
export const summarySchema = z.strictObject({
  year: yearSchema, orders: z.number().int().nonnegative(),
  revenue: z.string().max(80), products: z.number().int().nonnegative(),
  customers: z.number().int().nonnegative(),
});
export const statusResult = z.strictObject({
  status: statusSchema, currentStep: z.string().max(100), summary: summarySchema.optional(),
  failedStep: z.string().max(100).optional(), reason: z.string().max(240).optional(),
  nextAction: z.string().max(160).optional(),
});
export class ReportInputError extends Error {}
export class ReportRefused extends Error {}
export class ReportCancelled extends Error {}
export const APPROVAL_EVENT = 'report-approved';
export const SIZE_CONFIRM_EVENT = 'size-confirm';
export const SIZE_CONFIRM_KEY = 'size-confirm';
export const PAGE_SIZE = 100;
export const MAX_PAGES = 900; // + lifecycle/wait/failure steps stays below the Free plan's 1,024.
export const MAX_PARTIAL_BYTES = 64 * 1024; // Far below Workflows' 1 MiB per result.
export type Cursor = { orderId: number; line: number };
export type PartialTotals = {
  cursor: Cursor | null; more: boolean; orders: number; revenue: string;
  months: { key: string; revenue: string }[];
  products: { key: number; revenue: string; units: string }[];
  customers: { key: number; revenue: string }[];
};
