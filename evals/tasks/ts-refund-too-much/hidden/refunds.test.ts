import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Depot } from '../src/depot.ts';

type Lines = Array<{ sku: string; quantity: number }>;

function delivered(lines: Lines, coupon?: string, customerId = 'C1') {
  const depot = new Depot();
  depot.catalog.add({ sku: 'MUG-01', name: 'Mug', price: 1_250, taxClass: 'standard', grams: 100 });
  depot.catalog.add({ sku: 'TEA-10', name: 'Tea', price: 499, taxClass: 'reduced', grams: 100 });
  depot.catalog.add({ sku: 'BAG-03', name: 'Bag', price: 278, taxClass: 'standard', grams: 100 });
  for (const sku of ['MUG-01', 'TEA-10', 'BAG-03']) depot.stock.receive(sku, 500);
  depot.customers.add({ name: 'Ada', email: 'ada@example.com', country: 'AT' });
  depot.customers.add({ name: 'Bruno', email: 'bruno@example.com', country: 'DE', taxNumber: 'DE1' });
  depot.coupons.add({ code: 'TENOFF', kind: 'percent', basisPoints: 1_000, minimum: 0 });
  depot.coupons.add({ code: 'SEVEN', kind: 'amount', amount: 700, minimum: 0 });
  const { id } = depot.orders.place({ customerId, lines, coupon });
  depot.orders.move(id, 'paid');
  depot.orders.move(id, 'packed');
  depot.shipments.arrived(depot.shipments.ship(id).id);
  const order = depot.orders.get(id);
  const paid = (sku: string) => { const line = order.lines.find((entry) => entry.sku === sku)!; return line.net - line.discount + line.tax; };
  return { depot, id, order, paid };
}

test('10 mugs with a coupon give back what they cost', () => {
  const { depot, id, order, paid } = delivered([{ sku: 'MUG-01', quantity: 10 }], 'TENOFF');
  const { refund } = depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 10 }]);
  assert.equal(refund, paid('MUG-01'));
  assert.equal(refund, order.totals.total - order.totals.shipping);
});

test('the lower price for many pieces counts too', () => {
  const { depot, id, paid } = delivered([{ sku: 'MUG-01', quantity: 20 }]);
  assert.equal(depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 5 }]).refund, Math.floor(paid('MUG-01') / 4));
});

test('several returns add up to exactly what was paid', () => {
  const lines = [{ sku: 'MUG-01', quantity: 7 }, { sku: 'TEA-10', quantity: 13 }];
  for (const coupon of [undefined, 'TENOFF', 'SEVEN']) {
    const { depot, id, paid } = delivered(lines, coupon);
    for (const { sku, quantity } of lines) {
      let back = 0;
      for (let piece = 1; piece <= quantity; piece++) {
        back += depot.returns.receive(id, [{ sku, quantity: 1 }]).refund;
        assert.equal(back, Math.floor((paid(sku) * piece) / quantity), `${sku}, ${piece} pieces, ${coupon}`);
      }
      assert.equal(back, paid(sku));
    }
  }
});

test('3 pieces give a third each, and the last one gives the rest', () => {
  // 3 bags for 2.78 are 8.34, and the tax is 1.67. That makes 10.01.
  const { depot, id, paid } = delivered([{ sku: 'BAG-03', quantity: 3 }]);
  const refunds = [1, 1, 1].map((quantity) => depot.returns.receive(id, [{ sku: 'BAG-03', quantity }]).refund);
  const total = paid('BAG-03');
  assert.deepEqual(refunds, [Math.floor(total / 3), Math.floor((total * 2) / 3) - Math.floor(total / 3), total - Math.floor((total * 2) / 3)]);
});

test('a company that paid no tax gets no tax back', () => {
  const { depot, id, paid } = delivered([{ sku: 'MUG-01', quantity: 12 }], 'TENOFF', 'C2');
  assert.equal(depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 12 }]).refund, paid('MUG-01'));
});

test('the credit note shows the amounts of the return', () => {
  const { depot, id, order } = delivered([{ sku: 'MUG-01', quantity: 10 }, { sku: 'TEA-10', quantity: 3 }], 'TENOFF');
  const received = depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 3 }, { sku: 'TEA-10', quantity: 3 }]);
  const amounts = depot.invoices.creditNote(order, received).match(/-?\d+\.\d\d$/gm)!.map((amount) => Number(amount.replace('.', '')));
  assert.deepEqual(amounts, [...received.lines.map(({ refund }) => refund), received.refund]);
});

test('the day report shows the refunds of the returns', () => {
  const { depot, id } = delivered([{ sku: 'MUG-01', quantity: 10 }, { sku: 'TEA-10', quantity: 3 }], 'SEVEN');
  const refunds = [
    depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 3 }]).refund,
    depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 4 }, { sku: 'TEA-10', quantity: 1, condition: 'damaged' }]).refund,
  ];
  assert.equal(depot.reports.days().reduce((all, day) => all + day.refunds, 0), refunds[0]! + refunds[1]!);
});

test('an order without a discount still works', () => {
  const { depot, id } = delivered([{ sku: 'MUG-01', quantity: 2 }]);
  assert.equal(depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]).refund, 1_500);
});
