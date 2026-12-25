import { conflict, invalid, notFound } from './errors.ts';
import type { EventBus } from './events.ts';
import { sum, type Cents } from './money.ts';
import type { Order, Orders } from './orders.ts';
import { refundFor } from './refunds.ts';
import type { Stock } from './stock.ts';

export type Condition = 'like_new' | 'damaged';
export type ReturnLine = { sku: string; quantity: number; condition: Condition; refund: Cents };
export type Return = { id: string; orderId: string; lines: ReturnLine[]; refund: Cents; receivedAt: number };

export type NewReturnLine = { sku: string; quantity: number; condition?: Condition };

const DAY = 24 * 60 * 60 * 1000;
export const RETURN_DAYS = 30;

export class Returns {
  readonly #returns = new Map<string, Return>();
  #next = 1;
  readonly #orders: Orders;
  readonly #stock: Stock;
  readonly #bus: EventBus;
  readonly #now: () => number;

  constructor(parts: { orders: Orders; stock: Stock; bus: EventBus; now: () => number }) {
    this.#orders = parts.orders;
    this.#stock = parts.stock;
    this.#bus = parts.bus;
    this.#now = parts.now;
  }

  /** The parcel is back in the building. Pieces that are like new go back on the shelf. */
  receive(orderId: string, wanted: NewReturnLine[]): Return {
    const order = this.#orders.get(orderId);
    if (order.status !== 'delivered') throw conflict(`Order ${orderId} is ${order.status}, so nothing can come back`);
    if (this.#now() > order.statusAt + RETURN_DAYS * DAY) throw conflict(`Order ${orderId} arrived more than ${RETURN_DAYS} days ago`);
    if (wanted.length === 0) throw invalid('A return needs at least one line');
    if (new Set(wanted.map(({ sku }) => sku)).size < wanted.length) throw invalid('A product is in this return twice');
    const lines = wanted.map((line) => this.#check(order, line));
    const received: Return = { id: `R${this.#next++}`, orderId, lines, refund: sum(lines.map((line) => line.refund)), receivedAt: this.#now() };
    this.#returns.set(received.id, received);
    for (const { sku, quantity, condition } of lines) if (condition === 'like_new') this.#stock.receive(sku, quantity, received.id);
    this.#bus.emit('return.received', { returnId: received.id, orderId, refund: received.refund });
    return received;
  }

  /** How many pieces have come back already. */
  returned(orderId: string, sku: string): number {
    return this.forOrder(orderId).flatMap(({ lines }) => lines).filter((line) => line.sku === sku).reduce((pieces, line) => pieces + line.quantity, 0);
  }

  get(id: string): Return {
    const found = this.#returns.get(id);
    if (!found) throw notFound('return', id);
    return found;
  }

  forOrder(orderId: string): Return[] {
    return [...this.#returns.values()].filter((entry) => entry.orderId === orderId);
  }

  list(): Return[] {
    return [...this.#returns.values()];
  }

  #check(order: Order, { sku, quantity, condition = 'like_new' }: NewReturnLine): ReturnLine {
    const line = order.lines.find((entry) => entry.sku === sku);
    if (!line) throw invalid(`${sku} is not in order ${order.id}`);
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw invalid(`${quantity} is not a quantity`);
    const before = this.returned(order.id, sku);
    if (before + quantity > line.quantity) throw invalid(`Only ${line.quantity - before} pieces of ${sku} can still come back`);
    return { sku, quantity, condition, refund: refundFor(line, quantity, before) };
  }

  dump(): Return[] {
    return this.list();
  }

  load(returns: Return[]): void {
    this.#returns.clear();
    for (const entry of returns) this.#returns.set(entry.id, entry);
    this.#next = Math.max(0, ...returns.map(({ id }) => Number(id.slice(1)))) + 1;
  }
}
