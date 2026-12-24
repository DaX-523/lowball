import type { Store } from './store.ts';
import { getOrders, getUser } from './users.ts';

export type Row = { name: string; orders: number; cents: number };

async function loadRow(store: Store, id: number): Promise<Row> {
  const user = await getUser(store, id);
  const orders = await getOrders(store, id);
  return { name: user.name, orders: orders.length, cents: orders.reduce((sum, order) => sum + order.cents, 0) };
}

/** Loads all users at the same time. The rows come in the order of `ids`. */
export async function dashboard(store: Store, ids: number[]): Promise<Row[]> {
  const rows = await Promise.all(ids.map((id) => loadRow(store, id)));
  store.log(`dashboard: ${ids.length} users`);
  return rows;
}
