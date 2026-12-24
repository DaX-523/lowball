export type Order = {
  id: string;
  customer: string;
  /** Milliseconds since 1970. */
  createdAt: number;
};

/** Newest first. Orders with the same time are sorted by id, so the list always has one fixed order. */
export function compareOrders(a: Pick<Order, 'id' | 'createdAt'>, b: Pick<Order, 'id' | 'createdAt'>): number {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export class OrderStore {
  readonly #orders = new Map<string, Order>();

  add(order: Order): void {
    if (this.#orders.has(order.id)) throw new Error(`Order ${order.id} exists already`);
    this.#orders.set(order.id, order);
  }

  remove(id: string): boolean {
    return this.#orders.delete(id);
  }

  newestFirst(): Order[] {
    return [...this.#orders.values()].sort(compareOrders);
  }
}
