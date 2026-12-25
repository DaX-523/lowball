import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoDepot, LINES, orderThatIs } from './helpers.ts';

test('holds stock while an order is open, and gives it back', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'paid');
  assert.equal(depot.stock.held('MUG-01'), 2);
  assert.equal(depot.stock.available('MUG-01'), 98);
  assert.equal(depot.stock.onHand('MUG-01'), 100);
  depot.orders.cancel(order.id);
  assert.equal(depot.stock.held('MUG-01'), 0);
  assert.equal(depot.stock.onHand('MUG-01'), 100);
});

test('holds all lines or none', () => {
  const { depot } = demoDepot();
  const lines = [{ sku: 'MUG-01', quantity: 5 }, { sku: 'TEA-10', quantity: 101 }];
  assert.throws(() => depot.orders.place({ customerId: 'C1', lines }), { code: 'conflict', message: /TEA-10/ });
  assert.equal(depot.stock.held('MUG-01'), 0);
  assert.equal(depot.orders.place({ customerId: 'C1', lines: LINES }).id, 'O1');
});

test('keeps the price an order was placed with', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'placed');
  depot.catalog.setPrice('MUG-01', 9_999);
  assert.equal(depot.orders.get(order.id).lines[0]!.price, 1_250);
});

test('an order goes through its life in one direction', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'placed');
  assert.throws(() => depot.orders.move(order.id, 'packed'), { code: 'conflict' });
  assert.throws(() => depot.orders.move(order.id, 'shipped'), { code: 'conflict' });
  depot.orders.move(order.id, 'paid');
  assert.throws(() => depot.orders.move(order.id, 'placed'), { code: 'conflict' });
  const sent = orderThatIs(depot, 'shipped');
  assert.throws(() => depot.orders.cancel(sent.id), { code: 'conflict' });
});

test('lists orders, newest first', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'placed');
  orderThatIs(depot, 'paid', LINES, 'C3');
  orderThatIs(depot, 'placed', LINES, 'C3');
  assert.deepEqual(depot.orders.list().map(({ id }) => id), ['O3', 'O2', 'O1']);
  assert.deepEqual(depot.orders.list({ status: 'placed' }).map(({ id }) => id), ['O3', 'O1']);
  assert.deepEqual(depot.orders.list({ customerId: 'C3', status: 'paid' }).map(({ id }) => id), ['O2']);
});

test('warns when a product is running out', () => {
  const { depot } = demoDepot();
  const low: unknown[] = [];
  depot.bus.on('stock.low', (data) => low.push(data));
  depot.orders.place({ customerId: 'C1', lines: [{ sku: 'POT-07', quantity: 94 }] });
  assert.deepEqual(low, []);
  depot.orders.place({ customerId: 'C1', lines: [{ sku: 'POT-07', quantity: 2 }] });
  assert.deepEqual(low, [{ sku: 'POT-07', available: 4 }]);
});
