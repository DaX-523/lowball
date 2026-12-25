import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageFor } from '../src/messages.ts';
import { ORDER_STATUSES } from '../src/status.ts';
import { demoDepot, orderThatIs } from './helpers.ts';

test('an invoice shows lines, coupon, tax and shipping', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'paid', [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-10', quantity: 1 }], 'C1', 'TENOFF');
  const text = depot.invoices.invoice(order);
  const rows = text.split('\n').map((line) => line.replace(/\s+/g, ' '));
  for (const row of ['2 x Blue mug 25.00', 'Net 29.99', 'Coupon TENOFF -3.00', 'Tax 20% 4.50', 'Tax 10% 0.45', 'Shipping 4.90', 'Total 36.84']) assert.ok(rows.includes(row), row);
  assert.ok(rows.indexOf('Tax 20% 4.50') < rows.indexOf('Tax 10% 0.45'));
  assert.ok(text.split('\n').filter((line) => line.startsWith('Total')).every((line) => line.length === 60));
});

test('a company in another country sees that it pays the tax itself', () => {
  const { depot } = demoDepot();
  const text = depot.invoices.invoice(orderThatIs(depot, 'paid', undefined, 'C2'));
  assert.match(text, /Tax number DE811/);
  assert.match(text, /Tax is paid by the customer/);
});

test('there is no invoice before an order is paid', () => {
  const { depot } = demoDepot();
  assert.throws(() => depot.invoices.invoice(orderThatIs(depot, 'placed')), { code: 'conflict' });
  assert.throws(() => depot.invoices.invoice(orderThatIs(depot, 'cancelled')), { code: 'conflict' });
});

test('a credit note names what came back', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered', [{ sku: 'MUG-01', quantity: 2 }]);
  const note = depot.invoices.creditNote(order, depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 1 }]));
  assert.match(note, /^Credit note R1/);
  assert.match(note, /For invoice O1/);
  assert.match(note, /1 x Blue mug +15\.00/);
  assert.match(note, /We pay back +15\.00/);
});

test('writes to the customer at each important step', () => {
  const { depot, sent } = demoDepot();
  orderThatIs(depot, 'closed');
  assert.deepEqual(sent.map(({ subject }) => subject), [
    'We have your order O1', 'Your payment for O1 has arrived', 'Your order O1 is on its way', 'Your order O1 has arrived',
  ]);
  assert.match(sent[2]!.body, /Postbox: PB00000001AT/);
  assert.equal(sent[0]!.to, 'ada@example.com');
});

test('knows for every status if the customer gets a message', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'shipped');
  const facts = { customer: depot.customers.get('C1'), shipments: depot.shipments.forOrder(order.id) };
  for (const status of ORDER_STATUSES) assert.doesNotThrow(() => messageFor({ ...facts, order: { ...order, status } }), status);
});
