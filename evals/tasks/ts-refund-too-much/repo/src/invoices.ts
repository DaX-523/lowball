import type { Customers } from './customers.ts';
import { conflict } from './errors.ts';
import { format, sum, type Cents } from './money.ts';
import type { Order } from './orders.ts';
import { isTaxFree } from './pricing.ts';
import { pricePerPiece } from './refunds.ts';
import type { Return } from './returns.ts';
import { showRate, taxRate } from './tax.ts';

const WIDTH = 60;

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Text on the left and an amount on the right, always 60 characters wide. */
function row(label: string, amount: Cents): string {
  const right = format(amount);
  const room = WIDTH - right.length - 1;
  const left = label.length > room ? `${label.slice(0, room - 1)}…` : label;
  return `${left.padEnd(room)} ${right}`;
}

export class Invoices {
  readonly #customers: Customers;

  constructor(customers: Customers) {
    this.#customers = customers;
  }

  /** Orders that were never paid have no invoice. */
  invoice(order: Order): string {
    if (order.status === 'placed' || order.status === 'cancelled') throw conflict(`Order ${order.id} is ${order.status}, so there is no invoice`);
    const customer = this.#customers.get(order.customerId);
    const { net, discount, shipping, total } = order.totals;
    return [
      `Invoice ${order.id}`.padEnd(WIDTH - 10) + day(order.placedAt),
      customer.name,
      ...(customer.taxNumber ? [`Tax number ${customer.taxNumber}`] : []),
      '-'.repeat(WIDTH),
      ...order.lines.map((line) => row(`${line.quantity} x ${line.name}`, line.net)),
      '-'.repeat(WIDTH),
      row('Net', net),
      ...(discount > 0 ? [row(`Coupon ${order.coupon}`, -discount)] : []),
      ...this.#taxRows(order),
      ...(shipping > 0 ? [row('Shipping', shipping)] : []),
      row('Total', total),
      ...(isTaxFree(customer) ? ['Tax is paid by the customer.'] : []),
    ].join('\n');
  }

  creditNote(order: Order, received: Return): string {
    const customer = this.#customers.get(order.customerId);
    return [
      `Credit note ${received.id}`.padEnd(WIDTH - 10) + day(received.receivedAt),
      customer.name,
      `For invoice ${order.id}`,
      '-'.repeat(WIDTH),
      ...received.lines.map(({ sku, quantity }) => {
        const line = order.lines.find((entry) => entry.sku === sku)!;
        return row(`${quantity} x ${line.name}`, pricePerPiece(line) * quantity);
      }),
      '-'.repeat(WIDTH),
      row('We pay back', sum(received.lines.map(({ sku, quantity }) => pricePerPiece(order.lines.find((line) => line.sku === sku)!) * quantity))),
    ].join('\n');
  }

  /** One row for each tax rate, the highest first. */
  #taxRows(order: Order): string[] {
    const { country } = this.#customers.get(order.customerId);
    const byRate = Map.groupBy(order.lines.filter((line) => line.tax > 0), (line) => taxRate(country, line.taxClass));
    return [...byRate].sort(([a], [b]) => b - a).map(([rate, lines]) => row(`Tax ${showRate(rate)}`, sum(lines.map((line) => line.tax))));
  }
}
