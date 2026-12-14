import type { Client } from 'pg';
import { createInput, createOutput } from './order-schema';
import { customerExistsSql, insertOrderItemsSql } from './sales-queries';
import { orderSequence, type OrderInput } from './user-state';
import { recordOrderEvents } from './event-store';
import { tenant } from './tenant';
import { requireAuthority } from './authority';

export class SalesInputError extends Error {}

// Called inside forTenant's transaction, outside the Durable Object.
export async function saveOrder(client: Client, orgId: string, raw: OrderInput,
  submission?: { orderId?: number; reserve: (id: number) => Promise<number> }, requiredRole: 'member'|'admin' = 'member') {
  const { customerId, orderedOn, items } = createInput.parse(raw);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6))', [orgId]);
  let orderId = submission?.orderId;
  const existing = async (id: number) => Boolean((await client.query('SELECT order_id FROM sales.orders WHERE org_id = $1 AND order_id = $2', [orgId, id])).rowCount);
  if (submission && orderId !== undefined && await existing(orderId)) {
    return createOutput.parse({ orderId, orderedOn, lineCount: items.length });
  }
  if (!(await client.query(customerExistsSql, [orgId, customerId])).rowCount) throw new SalesInputError('Customer not found. Use a customer ID from your company.');
  const products = await client.query('SELECT product_id FROM sales.products WHERE org_id = $1 AND product_id = ANY($2::integer[])', [orgId, items.map(i => i.productId)]);
  if (products.rowCount !== items.length) throw new SalesInputError('Product not found. Check all product IDs and try again.');
  if (orderId === undefined) {
    const { rows: [row] } = await client.query('SELECT coalesce(max(order_id), 0)::integer AS maximum FROM sales.orders WHERE org_id = $1', [orgId]);
    orderId = await orderSequence().allocate(row.maximum);
    if (submission) orderId = await submission.reserve(orderId);
  }
  // Concurrent submissions may have reserved the same draft while awaiting Neon.
  if (submission && await existing(orderId)) {
    return createOutput.parse({ orderId, orderedOn, lineCount: items.length });
  }
  await requireAuthority(tenant(), requiredRole);
  await client.query('INSERT INTO sales.orders (org_id, order_id, customer_id, ordered_on) VALUES ($1, $2, $3, $4::date)', [orgId, orderId, customerId, orderedOn]);
  const { rowCount } = await client.query(insertOrderItemsSql, [orgId, orderId, items.map(i => i.productId), items.map(i => i.quantity)]);
  if (rowCount !== items.length) throw new SalesInputError('Product not found. Check all product IDs and try again.');
  await requireAuthority(tenant(), requiredRole);
  await recordOrderEvents(client, orgId, orderId, customerId, orderedOn);
  return createOutput.parse({ orderId, orderedOn, lineCount: rowCount });
}
