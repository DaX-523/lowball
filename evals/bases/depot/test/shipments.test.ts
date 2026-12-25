import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseCarrier } from '../src/shipments.ts';
import { demoDepot, orderThatIs } from './helpers.ts';

test('a parcel takes the pieces off the shelf', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'packed');
  const parcel = depot.shipments.ship(order.id);
  assert.equal(parcel.id, 'S1');
  assert.deepEqual(parcel.lines, [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-10', quantity: 3 }]);
  assert.equal(parcel.grams, 2 * 400 + 3 * 120 + 150);
  assert.equal(depot.stock.onHand('MUG-01'), 98);
  assert.equal(depot.stock.held('MUG-01'), 0);
  assert.equal(depot.orders.get(order.id).status, 'shipped');
});

test('only packed orders can be sent', () => {
  const { depot } = demoDepot();
  assert.throws(() => depot.shipments.ship(orderThatIs(depot, 'paid').id), { code: 'conflict' });
  assert.throws(() => depot.shipments.ship(orderThatIs(depot, 'shipped').id), { code: 'conflict' });
  assert.throws(() => depot.shipments.ship('O99'), { code: 'not_found' });
});

test('an order is delivered when its parcel arrives', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'shipped');
  const [parcel] = depot.shipments.forOrder(order.id);
  assert.ok(depot.shipments.arrived(parcel!.id).deliveredAt);
  assert.equal(depot.orders.get(order.id).status, 'delivered');
  assert.throws(() => depot.shipments.arrived(parcel!.id), { code: 'conflict' });
});

test('chooses the first carrier that takes the parcel', () => {
  assert.equal(chooseCarrier(2_000, 'FR').name, 'Postbox');
  assert.equal(chooseCarrier(2_001, 'DE').name, 'Overland');
  assert.equal(chooseCarrier(2_001, 'FR').name, 'Freightline');
  assert.equal(chooseCarrier(31_501, 'DE').name, 'Freightline');
  assert.throws(() => chooseCarrier(300_001, 'AT'), { code: 'invalid' });
});

test('finds a parcel by its tracking code, with or without spaces', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'shipped');
  assert.equal(depot.shipments.get('S1').tracking, 'PB00000001AT');
  assert.equal(depot.shipments.byTracking('pb 0000 0001 at')?.id, 'S1');
  assert.equal(depot.shipments.byTracking('PB2'), null);
});
