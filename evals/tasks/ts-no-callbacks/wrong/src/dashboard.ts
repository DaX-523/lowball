import type { Store } from './store.ts';
import { getOrders, getUser } from './users.ts';

export type Row = { name: string; orders: number; cents: number };

export async function dashboard(store: Store, ids: number[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (const id of ids) {
    const user = await getUser(store, id);
    const orders = await getOrders(store, id);
    rows.push({ name: user.name, orders: orders.length, cents: orders.reduce((sum, order) => sum + order.cents, 0) });
  }
  store.log(`dashboard: ${ids.length} users`);
  return rows;
}
