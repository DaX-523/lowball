import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cell, daysCsv, ordersCsv, stockCsv } from '../src/csv.ts';
import { may, maySetStatus, ROLES } from '../src/permissions.ts';
import { GROUPS } from '../src/reports.ts';
import { ORDER_STATUSES } from '../src/status.ts';
import { demoDepot, oneOfEach, orderThatIs } from './helpers.ts';

test('the overview counts every order once', () => {
  const { depot } = demoDepot();
  depot.orders.load(oneOfEach(depot));
  const overview = depot.reports.overview();
  assert.equal(overview.to_send.orders, 2);
  assert.equal(overview.lost.orders, 1);
  assert.equal(Object.values(overview).reduce((all, { orders }) => all + orders, 0), ORDER_STATUSES.length);
});

test('every status is in exactly one group', () => {
  for (const status of ORDER_STATUSES) {
    assert.equal(Object.values(GROUPS).filter((statuses) => statuses.includes(status)).length, 1, status);
  }
});

test('an order is income from the moment it is paid', () => {
  for (const order of oneOfEach(demoDepot().depot)) {
    const { depot } = demoDepot();
    depot.orders.load([order]);
    const unpaid = order.status === 'placed' || order.status === 'cancelled';
    assert.equal(depot.reports.days().length, unpaid ? 0 : 1, order.status);
  }
});

test('the day report has income, refunds and tax', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered', [{ sku: 'MUG-01', quantity: 2 }]);
  orderThatIs(depot, 'placed');
  depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 1 }]);
  const [today, ...others] = depot.reports.days();
  assert.deepEqual(others, []);
  assert.deepEqual({ ...today, day: '' }, { day: '', orders: 1, income: 3_490, refunds: 1_500, tax: 500 });
});

test('best sellers leave out what came back', () => {
  const { depot } = demoDepot();
  const order = orderThatIs(depot, 'delivered', [{ sku: 'MUG-01', quantity: 3 }, { sku: 'TEA-10', quantity: 2 }]);
  depot.returns.receive(order.id, [{ sku: 'MUG-01', quantity: 2 }]);
  assert.deepEqual(depot.reports.bestSellers().map(({ sku, pieces }) => [sku, pieces]), [['TEA-10', 2], ['MUG-01', 1]]);
  assert.equal(depot.reports.bestSellers(1).length, 1);
});

test('the stock report shows what is held', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'paid');
  const mugs = depot.reports.stock().find(({ sku }) => sku === 'MUG-01');
  assert.deepEqual(mugs, { sku: 'MUG-01', name: 'Blue mug', onHand: 100, held: 2, available: 98, value: 125_000 });
});

test('CSV cells are safe to open', () => {
  assert.equal(cell('plain'), 'plain');
  assert.equal(cell('a "b", c'), '"a ""b"", c"');
  assert.equal(cell('=1+1'), "'=1+1");
  assert.equal(cell(-5), '-5');
});

test('exports orders, days and stock', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'paid', [{ sku: 'MUG-01', quantity: 2 }]);
  const [head, first] = ordersCsv(depot.orders.list(), depot.customers).split('\r\n');
  assert.equal(head, 'Order,Day,Customer,Country,Status,Pieces,Total');
  assert.match(first!, /^O1,\d{4}-\d\d-\d\d,Ada,AT,paid,2,34\.9$/);
  assert.equal(daysCsv(depot.reports.days()).split('\r\n').length, 3);
  assert.match(stockCsv(depot.reports.stock()), /MUG-01,Blue mug,100,2,1250/);
});

test('roles can do their own work only', () => {
  assert.ok(may('packer', 'shipments.write'));
  assert.ok(!may('packer', 'orders.place'));
  assert.ok(!may('viewer', 'reports.read'));
  assert.ok(maySetStatus('clerk', 'paid'));
  assert.ok(!maySetStatus('packer', 'cancelled'));
});

test('a manager can give an order any status, and a viewer none', () => {
  for (const status of ORDER_STATUSES) {
    assert.ok(maySetStatus('manager', status), status);
    assert.ok(!maySetStatus('viewer', status), status);
    assert.ok(ROLES.some((role) => maySetStatus(role, status)), status);
  }
});
