import { Depot } from '../src/depot.ts';
import type { Message } from '../src/messages.ts';
import type { Order } from '../src/orders.ts';
import { ORDER_STATUSES, type OrderStatus } from '../src/status.ts';

/** A depot with four products and three customers. `sent` collects the messages. */
export function demoDepot() {
  const sent: Message[] = [];
  const depot = new Depot({ send: (message) => sent.push(message) });
  depot.catalog.add({ sku: 'MUG-01', name: 'Blue mug', price: 1_250, taxClass: 'standard', grams: 400 });
  depot.catalog.add({ sku: 'TEA-10', name: 'Green tea', price: 499, taxClass: 'reduced', grams: 120 });
  depot.catalog.add({ sku: 'POT-07', name: 'Tea pot', price: 3_999, taxClass: 'standard', grams: 1_300 });
  depot.catalog.add({ sku: 'BOOK-22', name: 'All about tea', price: 1_801, taxClass: 'zero', grams: 350 });
  for (const sku of ['MUG-01', 'TEA-10', 'POT-07', 'BOOK-22']) depot.stock.receive(sku, 100);
  depot.customers.add({ name: 'Ada', email: 'ada@example.com', country: 'AT' });
  depot.customers.add({ name: 'Bruno GmbH', email: 'office@bruno.example', country: 'DE', taxNumber: 'DE811' });
  depot.customers.add({ name: 'Chloé', email: 'chloe@example.com', country: 'FR' });
  depot.coupons.add({ code: 'TENOFF', kind: 'percent', basisPoints: 1_000, minimum: 0 });
  depot.coupons.add({ code: 'FIVER', kind: 'amount', amount: 500, minimum: 2_000 });
  return { depot, sent };
}

export const LINES = [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-10', quantity: 3 }];

/** One order in every status that there is, as if they had been loaded from a file. */
export function oneOfEach(depot: Depot): Order[] {
  const order = orderThatIs(depot, 'placed');
  return ORDER_STATUSES.map((status, index) => ({ ...order, id: `O${index + 1}`, status }));
}

/** Takes an order from the start to the status that is asked for, the way it really happens. */
export function orderThatIs(depot: Depot, status: OrderStatus, lines = LINES, customerId = 'C1', coupon?: string): Order {
  const { id } = depot.orders.place({ customerId, lines, coupon });
  const steps: Array<[OrderStatus, () => unknown]> = [
    ['placed', () => {}],
    ['paid', () => depot.orders.move(id, 'paid')],
    ['packed', () => depot.orders.move(id, 'packed')],
    ['shipped', () => depot.shipments.ship(id)],
    ['delivered', () => depot.shipments.arrived(depot.shipments.forOrder(id)[0]!.id)],
    ['closed', () => depot.orders.move(id, 'closed')],
  ];
  if (status === 'cancelled') return depot.orders.cancel(id);
  for (const [name, step] of steps) {
    step();
    if (name === status) break;
  }
  return depot.orders.get(id);
}
