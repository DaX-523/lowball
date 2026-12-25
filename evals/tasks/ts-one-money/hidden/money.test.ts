import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { invoice } from '../src/invoice.ts';
import { receipt } from '../src/receipt.ts';
import { refund } from '../src/refund.ts';

// Loaded inside the tests, because the file does not exist before the job is done.
const load = () => import(path.join(import.meta.dirname, '../src/money.ts'));

test('money.ts formats money', async () => {
  const { formatMoney } = await load();
  assert.equal(formatMoney(123_456, 'EUR'), '€1,234.56');
  assert.equal(formatMoney(5, 'USD'), '$0.05');
  assert.equal(formatMoney(123_456_789, 'GBP'), '£1,234,567.89');
});

test('money.ts works out tax', async () => {
  const { taxOn } = await load();
  assert.equal(taxOn(1_000, 19), 190);
  assert.equal(taxOn(33, 19), 6);
  assert.equal(taxOn(0, 19), 0);
});

test('the three files use it and have no copy left', () => {
  for (const name of ['invoice', 'receipt', 'refund']) {
    const file = readFileSync(path.join(import.meta.dirname, `../src/${name}.ts`), 'utf8');
    const code = file.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // Comments may show amounts.
    assert.match(code, /from '\.\/money(\.ts)?'|from "\.\/money(\.ts)?"/, name);
    assert.doesNotMatch(code, /toFixed|Math\.round|toLocaleString|Intl\.|€/, name);
  }
});

test('invoices are the same as before', () => {
  assert.equal(
    invoice([{ name: 'Bolt', cents: 33 }, { name: 'Nut', cents: 33 }, { name: 'Gift', cents: 0 }], 'EUR', 19),
    'Bolt: €0.33\nNut: €0.33\nGift: €0.00\nNet: €0.66\nTax 19%: €0.13\nTotal: €0.79',
  );
  assert.equal(invoice([{ name: 'Ship', cents: 250_000_000 }], 'USD', 0), 'Ship: $2,500,000.00\nNet: $2,500,000.00\nTax 0%: $0.00\nTotal: $2,500,000.00');
});

test('amounts below zero are the same as before, also where the copies differ', () => {
  const lines = [{ name: 'Desk', cents: 100_000 }, { name: 'Voucher', cents: -250_000 }];
  assert.equal(invoice(lines, 'EUR', 10), 'Desk: €1,000.00\nVoucher: €-2,500.00\nNet: €-1,500.00\nTax 10%: €-150.00\nTotal: €-1,650.00');
  assert.equal(receipt(lines, 'USD', 10), 'Desk $1,100.00\nVoucher $-2,750.00\nPaid $-1,650.00');
});

test('receipts are the same as before', () => {
  assert.equal(
    receipt([{ name: 'Bolt', cents: 33 }, { name: 'Nut', cents: 33 }, { name: 'Gift', cents: 0 }], 'EUR', 19),
    'Bolt €0.39\nNut €0.39\nGift free\nPaid €0.78',
  );
  assert.equal(receipt([{ name: 'Gift', cents: 0 }], 'EUR', 19), 'Gift free\nPaid free');
});

test('refunds are the same as before', () => {
  assert.equal(refund({ name: 'Desk', cents: 123_456 }, 'EUR', 19), 'Refund for Desk: -€1,469.13 (tax -€234.57)');
  assert.equal(refund({ name: 'Gift', cents: 0 }, 'GBP', 20), 'Refund for Gift: £0.00 (tax £0.00)');
});
