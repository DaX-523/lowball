import type { Callback, Store } from './store.ts';
import { getOrders, getUser } from './users.ts';

export type Row = { name: string; orders: number; cents: number };

/** Loads all users at the same time. The rows come in the order of `ids`. */
export function dashboard(store: Store, ids: number[], done: Callback<Row[]>): void {
  const rows: Row[] = [];
  let waiting = ids.length;
  let ended = false;

  const finish = (error: Error | null) => {
    if (ended) return;
    if (error) {
      ended = true;
      return done(error);
    }
    if (waiting > 0) return;
    ended = true;
    store.log(`dashboard: ${ids.length} users`);
    done(null, rows);
  };

  if (ids.length === 0) return finish(null);
  ids.forEach((id, index) => {
    getUser(store, id, (error, user) => {
      if (error) return finish(error);
      getOrders(store, id, (failed, orders = []) => {
        if (failed) return finish(failed);
        rows[index] = { name: user!.name, orders: orders.length, cents: orders.reduce((sum, order) => sum + order.cents, 0) };
        waiting--;
        finish(null);
      });
    });
  });
}
