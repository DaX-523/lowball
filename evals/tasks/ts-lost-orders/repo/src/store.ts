export type Order = {
  id: string;
  customer: string;
  /** Milliseconds since 1970. */
  createdAt: number;
};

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
    return [...this.#orders.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
}
