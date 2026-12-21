import { z } from 'zod';

export const widget = z.enum(['kpi','table','chart','form','report']);
export const layout = z.array(widget).min(1).max(5).refine(a => new Set(a).size === a.length);
export const row = z.strictObject({ label:z.string().max(500), value:z.string().max(120) });
export const panel = z.strictObject({
  type:widget, title:z.string().max(180), rows:z.array(row).max(25),
  note:z.string().max(500).optional(),
});
export const screen = z.strictObject({ source:z.enum(['get_sales_overview','get_product_performance','get_sales_forecast','compare_sales_periods','list_my_imports']), panels:z.array(panel).max(5) });
export type Panel = z.infer<typeof panel>;
export type Row = z.infer<typeof row>;
