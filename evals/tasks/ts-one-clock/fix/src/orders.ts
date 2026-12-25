import type { Catalog } from './catalog.ts';
import type { Customers } from './customers.ts';
import type { Coupons } from './discounts.ts';
import { conflict, notFound } from './errors.ts';
import type { EventBus } from './events.ts';
import { priceLines, totalsOf, type OrderLine, type Totals, type WantedLine } from './pricing.ts';
import { canMove, isFinal, type OrderStatus } from './status.ts';
import type { Stock } from './stock.ts';

export type Order = {
  id: string;
  customerId: string;
  status: OrderStatus;
  lines: OrderLine[];
  coupon: string | null;
  totals: Totals;
  placedAt: number;
  /** When it got the status it has now. */
  statusAt: number;
  note: string;
};

export type NewOrder = { customerId: string; lines: WantedLine[]; coupon?: string | undefined; note?: string | undefined };

export class Orders {
  readonly #orders = new Map<string, Order>();
  #next = 1;
  readonly #catalog: Catalog;
  readonly #customers: Customers;
  readonly #coupons: Coupons;
  readonly #stock: Stock;
  readonly #bus: EventBus;
  readonly #now: () => number;

  constructor(parts: { catalog: Catalog; customers: Customers; coupons: Coupons; stock: Stock; bus: EventBus; now: () => number }) {
    this.#catalog = parts.catalog;
    this.#customers = parts.customers;
    this.#coupons = parts.coupons;
    this.#stock = parts.stock;
    this.#bus = parts.bus;
    this.#now = parts.now;
  }

  /** What an order would cost. Nothing is saved or held. */
  quote({ customerId, lines, coupon }: NewOrder): { lines: OrderLine[]; totals: Totals } {
    const priced = priceLines(lines, this.#customers.get(customerId), this.#catalog, this.#coupons, coupon ?? null);
    return { lines: priced, totals: totalsOf(priced) };
  }

  place(input: NewOrder): Order {
    const { lines, totals } = this.quote(input);
    const id = `O${this.#next}`;
    this.#stock.hold(id, lines);
    this.#next += 1;
    const now = this.#now();
    const order: Order = {
      id, customerId: input.customerId, status: 'placed', lines, coupon: input.coupon?.trim().toUpperCase() ?? null, totals,
      placedAt: now, statusAt: now, note: input.note?.trim() ?? '',
    };
    this.#orders.set(id, order);
    this.#bus.emit('order.placed', { orderId: id, customerId: order.customerId, total: totals.total });
    return order;
  }

  get(id: string): Order {
    const order = this.#orders.get(id);
    if (!order) throw notFound('order', id);
    return order;
  }

  /** Newest first. */
  list(filter: { status?: OrderStatus; customerId?: string } = {}): Order[] {
    return [...this.#orders.values()]
      .filter(({ status }) => filter.status === undefined || status === filter.status)
      .filter(({ customerId }) => filter.customerId === undefined || customerId === filter.customerId)
      .sort((a, b) => b.placedAt - a.placedAt || Number(b.id.slice(1)) - Number(a.id.slice(1)));
  }

  move(id: string, to: OrderStatus): Order {
    const order = this.get(id);
    if (!canMove(order.status, to)) throw conflict(`Order ${id} is ${order.status}, so it cannot become ${to}`);
    const moved = { ...order, status: to, statusAt: this.#now() };
    this.#orders.set(id, moved);
    this.#bus.emit('order.status', { orderId: id, from: order.status, to });
    return moved;
  }

  cancel(id: string): Order {
    const order = this.move(id, 'cancelled');
    this.#stock.release(id);
    return order;
  }

  setNote(id: string, note: string): Order {
    const order = this.get(id);
    if (isFinal(order.status)) throw conflict(`Order ${id} is ${order.status}, so it cannot change`);
    const changed = { ...order, note: note.trim() };
    this.#orders.set(id, changed);
    return changed;
  }

  dump(): Order[] {
    return [...this.#orders.values()];
  }

  load(orders: Order[]): void {
    this.#orders.clear();
    for (const order of orders) this.#orders.set(order.id, order);
    this.#next = Math.max(0, ...orders.map(({ id }) => Number(id.slice(1)))) + 1;
  }
}
