import type { Catalog } from './catalog.ts';
import { sum, type Cents } from './money.ts';
import type { Order, Orders } from './orders.ts';
import type { Returns } from './returns.ts';
import type { OrderStatus } from './status.ts';
import type { Stock } from './stock.ts';

/** The office thinks in four groups. */
export type Group = 'to_pay' | 'to_send' | 'under_way' | 'done' | 'lost';
export const GROUPS: Record<Group, readonly OrderStatus[]> = {
  to_pay: ['placed'],
  to_send: ['paid', 'packed'],
  under_way: ['shipped'],
  done: ['delivered', 'closed'],
  lost: ['cancelled'],
};

export type DayReport = {
  day: string;
  orders: number;
  /** What customers paid, tax and shipping included. */
  income: Cents;
  refunds: Cents;
  /** Tax we owe for the orders of this day. */
  tax: Cents;
};
export type StockRow = { sku: string; name: string; onHand: number; held: number; available: number; value: Cents };
export type SellerRow = { sku: string; name: string; pieces: number; net: Cents };

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const PAID: ReadonlySet<OrderStatus> = new Set(['paid', 'packed', 'shipped', 'delivered', 'closed']);

export class Reports {
  readonly #orders: Orders;
  readonly #returns: Returns;
  readonly #stock: Stock;
  readonly #catalog: Catalog;

  constructor(parts: { orders: Orders; returns: Returns; stock: Stock; catalog: Catalog }) {
    this.#orders = parts.orders;
    this.#returns = parts.returns;
    this.#stock = parts.stock;
    this.#catalog = parts.catalog;
  }

  /** How many orders are in each group, and what they are worth. */
  overview(): Record<Group, { orders: number; total: Cents }> {
    const orders = this.#orders.list();
    const group = (name: Group) => {
      const found = orders.filter(({ status }) => GROUPS[name].includes(status));
      return { orders: found.length, total: sum(found.map(({ totals }) => totals.total)) };
    };
    return { to_pay: group('to_pay'), to_send: group('to_send'), under_way: group('under_way'), done: group('done'), lost: group('lost') };
  }

  /** One row for each day with an order or a return, oldest first. An order counts on the day it was placed. */
  days(): DayReport[] {
    const days = new Map<string, DayReport>();
    const rowFor = (day: string) => {
      const row = days.get(day) ?? { day, orders: 0, income: 0, refunds: 0, tax: 0 };
      days.set(day, row);
      return row;
    };
    for (const { placedAt, totals } of this.#paidOrders()) {
      const row = rowFor(dayOf(placedAt));
      row.orders += 1;
      row.income += totals.total;
      row.tax += totals.tax;
    }
    for (const { orderId, receivedAt, lines } of this.#returns.list()) {
      const order = this.#orders.get(orderId);
      // The share of the order that came back.
      const back = sum(lines.map(({ sku, quantity }) => order.lines.find((line) => line.sku === sku)!.price * quantity));
      const all = sum(order.lines.map(({ price, quantity }) => price * quantity));
      rowFor(dayOf(receivedAt)).refunds += Math.round(((order.totals.total - order.totals.shipping) * back) / all);
    }
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  /** What is on the shelves, at list price. */
  stock(): StockRow[] {
    return this.#catalog.list({ retired: true }).map(({ sku, name, price }) => {
      const [onHand, held] = [this.#stock.onHand(sku), this.#stock.held(sku)];
      return { sku, name, onHand, held, available: onHand - held, value: onHand * price };
    }).filter(({ onHand }) => onHand > 0);
  }

  /** Pieces sold, minus the ones that came back. */
  bestSellers(limit = 10): SellerRow[] {
    const rows = new Map<string, SellerRow>();
    for (const order of this.#paidOrders()) {
      for (const { sku, name, quantity, net, discount } of order.lines) {
        const row = rows.get(sku) ?? { sku, name, pieces: 0, net: 0 };
        row.pieces += quantity - this.#returns.returned(order.id, sku);
        row.net += net - discount;
        rows.set(sku, row);
      }
    }
    return [...rows.values()].sort((a, b) => b.pieces - a.pieces || a.sku.localeCompare(b.sku)).slice(0, limit);
  }

  #paidOrders(): Order[] {
    return this.#orders.list().filter(({ status }) => PAID.has(status));
  }
}
