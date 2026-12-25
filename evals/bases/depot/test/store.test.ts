import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Depot } from '../src/depot.ts';
import { ORDER_STATUSES } from '../src/status.ts';
import { load, save } from '../src/store.ts';
import { demoDepot, oneOfEach, orderThatIs } from './helpers.ts';

/** Saves a depot and loads it into a new one. */
const reopen = (depot: Depot) => new Depot().load(load(save(depot.dump())));

test('loads what was saved, with orders of every status', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'closed');
  depot.orders.load(oneOfEach(depot));
  const again = reopen(depot);
  assert.deepEqual(again.dump(), depot.dump());
  assert.deepEqual(again.orders.list().map(({ status }) => status).toReversed(), [...ORDER_STATUSES]);
});

test('goes on where it stopped', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'packed');
  const again = reopen(depot);
  assert.equal(again.stock.held('MUG-01'), 2);
  assert.equal(again.shipments.ship(order.id).id, 'S1');
  assert.equal(orderThatIs(again, 'placed').id, 'O2');
  assert.equal(again.customers.add({ name: 'Dora', email: 'dora@example.com', country: 'NL' }).id, 'C4');
});

test('writes one letter for a status, for the scanner', () => {
  const { depot } = demoDepot();
  depot.orders.load(oneOfEach(depot));
  const letters = (JSON.parse(save(depot.dump())) as { orders: Array<{ s: string }> }).orders.map(({ s }) => s);
  assert.ok(letters.every((letter) => /^[A-Z]$/.test(letter)));
  assert.equal(new Set(letters).size, ORDER_STATUSES.length);
});

test('reads files of version 1, from before returns', () => {
  const { depot } = demoDepot();
  const { returns: _returns, audit: _audit, ...old } = JSON.parse(save(depot.dump()));
  const state = load(JSON.stringify({ ...old, version: 1 }));
  assert.deepEqual([state.returns, state.audit], [[], []]);
});

test('refuses files that it does not know', () => {
  assert.throws(() => load('hello'), { code: 'invalid' });
  assert.throws(() => load('{"version": 3}'), { code: 'invalid', message: /version 3/ });
  assert.throws(() => load('{"version": 2, "orders": []}'), { code: 'invalid', message: /not complete/ });
});
