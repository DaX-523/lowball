import type { Store } from './store.ts';

export type User = { id: number; name: string };
export type Order = { cents: number };

/** The store works with callbacks. `what` is used in the error message. */
function load(store: Store, key: string, what: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    store.get(key, (error, value) => {
      if (error) reject(new Error(`Could not load ${what}: ${error.message}`));
      else resolve(value);
    });
  });
}

export async function getUser(store: Store, id: number): Promise<User> {
  const user = await load(store, `user:${id}`, `user ${id}`);
  if (!user) throw new Error(`There is no user ${id}`);
  return user as User;
}

/** Someone who never ordered has no entry in the store. */
export async function getOrders(store: Store, id: number): Promise<Order[]> {
  const orders = await load(store, `orders:${id}`, `the orders of user ${id}`);
  return (orders as Order[] | undefined) ?? [];
}
