import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoDepot, orderThatIs } from './helpers.ts';

test('good pieces go back on the shelf, damaged ones do not', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered');
  depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 1 }, { sku: 'TEA-10', quantity: 2, condition: 'damaged' }]);
  assert.equal(depot.stock.onHand('MUG-01'), 99);
  assert.equal(depot.stock.onHand('TEA-10'), 97);
});

test('pays back the price and the tax', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered', [{ sku: 'MUG-01', quantity: 2 }]);
  assert.equal(depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 1 }]).refund, 1_500);
  assert.equal(depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 1 }]).refund, 1_500);
});

test('nobody can send back more than they bought', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered');
  depot.returns.receive(order.id, [{ sku: 'TEA-10', quantity: 2 }]);
  assert.throws(() => depot.returns.receive(order.id, [{ sku: 'TEA-10', quantity: 2 }]), { code: 'invalid', message: /Only 1/ });
  assert.throws(() => depot.returns.receive(order.id, [{ sku: 'POT-07', quantity: 1 }]), { code: 'invalid' });
  assert.throws(() => depot.returns.receive(order.id, []), { code: 'invalid' });
});

test('only orders that have arrived can come back', () => {
  const { depot } = demoDepot();
  for (const status of ['paid', 'shipped', 'closed'] as const) {
    const { id } = orderThatIs(depot, status);
    assert.throws(() => depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]), { code: 'conflict' });
  }
});
