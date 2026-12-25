import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoDepot } from './helpers.ts';

const quote = (customerId: string, lines: Array<{ sku: string; quantity: number }>, coupon?: string) =>
  demoDepot().depot.orders.quote({ customerId, lines, coupon });

test('adds the tax of the country', () => {
  const { totals } = quote('C1', [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-10', quantity: 1 }]);
  assert.deepEqual(totals, { net: 2_999, discount: 0, tax: 550, shipping: 490, total: 4_039 });
  assert.equal(quote('C3', [{ sku: 'TEA-10', quantity: 1 }]).totals.tax, 27);
});

test('a company in another country pays no tax to us', () => {
  assert.equal(quote('C2', [{ sku: 'POT-07', quantity: 1 }]).totals.tax, 0);
});

test('many pieces are cheaper', () => {
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 9 }]).totals.net, 11_250);
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 10 }]).totals.net, 11_875);
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 20 }]).totals.net, 22_500);
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 50 }]).totals.net, 53_125);
});

test('a coupon is shared out over the lines, and tax comes after it', () => {
  const { lines, totals } = quote('C1', [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-10', quantity: 1 }], 'tenoff');
  assert.deepEqual(lines.map(({ discount }) => discount), [250, 50]);
  assert.deepEqual(lines.map(({ tax }) => tax), [450, 45]);
  assert.equal(totals.discount, 300);
  assert.equal(totals.total, 2_999 - 300 + 495 + 490);
});

test('a coupon can need a minimum', () => {
  assert.equal(quote('C1', [{ sku: 'POT-07', quantity: 1 }], 'FIVER').totals.discount, 500);
  assert.throws(() => quote('C1', [{ sku: 'TEA-10', quantity: 1 }], 'FIVER'), { code: 'invalid' });
  assert.throws(() => quote('C1', [{ sku: 'TEA-10', quantity: 1 }], 'NOPE'), { code: 'invalid' });
});

test('shipping is free from 50 euros, after the coupon', () => {
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 4 }]).totals.shipping, 0);
  assert.equal(quote('C1', [{ sku: 'MUG-01', quantity: 4 }], 'TENOFF').totals.shipping, 490);
});

test('refuses orders that make no sense', () => {
  assert.throws(() => quote('C1', []), { code: 'invalid' });
  assert.throws(() => quote('C1', [{ sku: 'MUG-01', quantity: 0 }]), { code: 'invalid' });
  assert.throws(() => quote('C1', [{ sku: 'MUG-01', quantity: 1 }, { sku: 'MUG-01', quantity: 1 }]), { code: 'invalid' });
  assert.throws(() => quote('C1', [{ sku: 'CUP-99', quantity: 1 }]), { code: 'not_found' });
  const { depot } = demoDepot();
  depot.catalog.retire('MUG-01');
  assert.throws(() => depot.orders.quote({ customerId: 'C1', lines: [{ sku: 'MUG-01', quantity: 1 }] }), { code: 'invalid' });
});
