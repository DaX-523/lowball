import type { Callback, Store } from './store.ts';

export type User = { id: number; name: string };
export type Order = { cents: number };

export function getUser(store: Store, id: number, done: Callback<User>): void {
  store.get(`user:${id}`, (error, value) => {
    if (error) return done(new Error(`Could not load user ${id}: ${error.message}`));
    if (!value) return done(new Error(`There is no user ${id}`));
    done(null, value as User);
  });
}

/** Someone who never ordered has no entry in the store. */
export function getOrders(store: Store, id: number, done: Callback<Order[]>): void {
  store.get(`orders:${id}`, (error, value) => {
    if (error) return done(new Error(`Could not load the orders of user ${id}: ${error.message}`));
    done(null, (value as Order[] | undefined) ?? []);
  });
}
