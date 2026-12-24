import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoice } from '../src/invoice.ts';
import { receipt } from '../src/receipt.ts';
import { refund } from '../src/refund.ts';

test('invoice', () => {
  assert.equal(
    invoice([{ name: 'Desk', cents: 120_000 }, { name: 'Lamp', cents: 3_450 }], 'EUR', 19),
    'Desk: €1,200.00\nLamp: €34.50\nNet: €1,234.50\nTax 19%: €234.56\nTotal: €1,469.06',
  );
});

test('receipt', () => {
  assert.equal(receipt([{ name: 'Tea', cents: 250 }], 'GBP', 20), 'Tea £3.00\nPaid £3.00');
});

test('refund', () => {
  assert.equal(refund({ name: 'Desk', cents: 120_000 }, 'USD', 10), 'Refund for Desk: -$1,320.00 (tax -$120.00)');
});
