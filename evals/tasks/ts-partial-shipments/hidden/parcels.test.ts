import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Depot } from '../src/depot.ts';
import type { Message } from '../src/messages.ts';
import { maySetStatus } from '../src/permissions.ts';
import type { OrderStatus } from '../src/status.ts';
import { load, save } from '../src/store.ts';

const PART = 'partly_shipped' as OrderStatus;

/** An order of 5 mugs and 2 pots, packed. */
function packed() {
  const sent: Message[] = [];
  const depot = new Depot({ send: (message) => sent.push(message) });
  depot.catalog.add({ sku: 'MUG-01', name: 'Mug', price: 1_000, taxClass: 'standard', grams: 300 });
  depot.catalog.add({ sku: 'POT-07', name: 'Pot', price: 3_000, taxClass: 'standard', grams: 900 });
  for (const sku of ['MUG-01', 'POT-07']) depot.stock.receive(sku, 20);
  depot.customers.add({ name: 'Ada', email: 'ada@example.com', country: 'AT' });
  const { id } = depot.orders.place({ customerId: 'C1', lines: [{ sku: 'MUG-01', quantity: 5 }, { sku: 'POT-07', quantity: 2 }] });
  depot.orders.move(id, 'paid');
  depot.orders.move(id, 'packed');
  return { depot, id, sent, status: () => depot.orders.get(id).status as string };
}

const part = [{ sku: 'MUG-01', quantity: 3 }];
const byName = (lines: Array<{ sku: string; quantity: number }>) => lines.map(({ sku, quantity }) => `${quantity} ${sku}`).sort();

test('sends a part, and then the rest', () => {
  const { depot, id, status } = packed();
  assert.deepEqual(byName(depot.shipments.ship(id, part).lines), ['3 MUG-01']);
  assert.equal(status(), 'partly_shipped');
  assert.equal(depot.stock.onHand('MUG-01'), 17);
  assert.equal(depot.stock.held('MUG-01'), 2);
  assert.equal(depot.stock.held('POT-07'), 2);
  assert.deepEqual(byName(depot.shipments.ship(id).lines), ['2 MUG-01', '2 POT-07']);
  assert.equal(status(), 'shipped');
  assert.equal(depot.stock.held('POT-07'), 0);
  assert.equal(depot.stock.onHand('POT-07'), 18);
});

test('stays partly shipped over several parts', () => {
  const { depot, id, status } = packed();
  depot.shipments.ship(id, part);
  depot.shipments.ship(id, [{ sku: 'POT-07', quantity: 1 }]);
  assert.equal(status(), 'partly_shipped');
  depot.shipments.ship(id, [{ sku: 'POT-07', quantity: 1 }, { sku: 'MUG-01', quantity: 2 }]);
  assert.equal(status(), 'shipped');
  assert.throws(() => depot.shipments.ship(id), { code: 'conflict' });
});

test('a list with everything, or no list, sends the whole order at once', () => {
  const one = packed();
  one.depot.shipments.ship(one.id, [{ sku: 'MUG-01', quantity: 5 }, { sku: 'POT-07', quantity: 2 }]);
  assert.equal(one.status(), 'shipped');
  const other = packed();
  other.depot.shipments.ship(other.id);
  assert.equal(other.status(), 'shipped');
});

test('refuses lists that make no sense, and changes nothing', () => {
  const { depot, id, status } = packed();
  depot.shipments.ship(id, part);
  const before = JSON.stringify(depot.dump());
  for (const lines of [
    [], [{ sku: 'TEA-10', quantity: 1 }], [{ sku: 'MUG-01', quantity: 1 }, { sku: 'MUG-01', quantity: 1 }],
    [{ sku: 'POT-07', quantity: 0 }], [{ sku: 'POT-07', quantity: 1.5 }], [{ sku: 'MUG-01', quantity: 3 }],
    [{ sku: 'POT-07', quantity: 1 }, { sku: 'MUG-01', quantity: 3 }],
  ]) assert.throws(() => depot.shipments.ship(id, lines), { code: 'invalid' }, JSON.stringify(lines));
  assert.equal(JSON.stringify(depot.dump()), before);
  assert.equal(status(), 'partly_shipped');
});

test('is delivered only when everything has left and arrived', () => {
  const { depot, id, status } = packed();
  const first = depot.shipments.ship(id, part);
  depot.shipments.arrived(first.id);
  assert.equal(status(), 'partly_shipped');
  const second = depot.shipments.ship(id, [{ sku: 'MUG-01', quantity: 2 }]);
  const third = depot.shipments.ship(id);
  depot.shipments.arrived(third.id);
  assert.equal(status(), 'shipped');
  depot.shipments.arrived(second.id);
  assert.equal(status(), 'delivered');
});

test('cannot be cancelled any more', () => {
  const { depot, id } = packed();
  depot.shipments.ship(id, part);
  assert.throws(() => depot.orders.cancel(id), { code: 'conflict' });
});

test('the saved file keeps the status, with a letter of its own for the scanner', () => {
  const { depot, id } = packed();
  depot.shipments.ship(id, part);
  const file = save(depot.dump());
  const letter = (JSON.parse(file) as { orders: Array<{ s: string }> }).orders[0]!.s;
  assert.match(letter, /^[A-Z]$/);
  assert.ok(!['N', 'B', 'P', 'S', 'D', 'C', 'X'].includes(letter));
  const again = new Depot().load(load(file));
  assert.equal(again.orders.get(id).status, 'partly_shipped');
  again.shipments.ship(id);
  assert.equal(again.orders.get(id).status, 'shipped');
});

test('the office sees it as paid and under way', () => {
  const { depot, id } = packed();
  depot.shipments.ship(id, part);
  assert.equal(depot.reports.overview().under_way.orders, 1);
  assert.equal(depot.reports.days()[0]?.income, depot.orders.get(id).totals.total);
  assert.deepEqual(depot.reports.bestSellers().map(({ sku }) => sku), ['MUG-01', 'POT-07']);
});

test('packers and managers may set it', () => {
  assert.deepEqual((['viewer', 'packer', 'clerk', 'manager'] as const).filter((role) => maySetStatus(role, PART)), ['packer', 'manager']);
});

test('the customer gets one message for the first part and one for the end', () => {
  const { depot, id, sent } = packed();
  sent.length = 0;
  depot.shipments.ship(id, part);
  depot.shipments.ship(id, [{ sku: 'POT-07', quantity: 1 }]);
  depot.shipments.ship(id);
  assert.deepEqual(sent.map(({ subject }) => subject), ['A part of your order O1 is on its way', 'Your order O1 is on its way']);
});
