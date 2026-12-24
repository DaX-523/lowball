import { decodeCursor, encodeCursor } from './cursor.ts';
import type { Order, OrderStore } from './store.ts';

export type Page = { orders: Order[]; next: string | null };

export function listOrders(store: OrderStore, options: { limit?: number; cursor?: string } = {}): Page {
  const { limit = 20, cursor } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit must be from 1 to 100');

  const after = cursor === undefined ? null : decodeCursor(cursor);
  const rows = store.newestFirst().filter((order) => !after || order.createdAt < after.createdAt);
  const orders = rows.slice(0, limit);
  const last = orders.at(-1);
  return { orders, next: last && rows.length > limit ? encodeCursor({ createdAt: last.createdAt }) : null };
}
