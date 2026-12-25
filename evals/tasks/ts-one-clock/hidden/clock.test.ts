import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Depot } from '../src/depot.ts';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2031, 0, 1);

function depotAt(time: { now: number } | null) {
  const depot = new Depot({ ...(time && { now: () => time.now }) });
  depot.catalog.add({ sku: 'MUG-01', name: 'Mug', price: 1_000, taxClass: 'standard', grams: 300 });
  depot.stock.receive('MUG-01', 50);
  depot.customers.add({ name: 'Ada', email: 'ada@example.com', country: 'AT' });
  return depot;
}

function place(depot: Depot): string {
  return depot.orders.place({ customerId: 'C1', lines: [{ sku: 'MUG-01', quantity: 4 }] }).id;
}

/** Each step happens one hour after the last one. */
function delivered(depot: Depot, time: { now: number }): string {
  const id = place(depot);
  const later = () => { time.now += 3_600_000; };
  later(); depot.orders.move(id, 'paid');
  later(); depot.orders.move(id, 'packed');
  later(); const { id: parcel } = depot.shipments.ship(id);
  later(); depot.shipments.arrived(parcel);
  return id;
}

test('orders and parcels get the time of the clock', () => {
  const time = { now: START };
  const depot = depotAt(time);
  const id = delivered(depot, time);
  const { placedAt, statusAt } = depot.orders.get(id);
  const [parcel] = depot.shipments.forOrder(id);
  assert.deepEqual([placedAt, parcel!.sentAt, parcel!.deliveredAt, statusAt].map((at) => (at! - START) / 3_600_000), [0, 3, 4, 4]);
});

test('stock movements and returns get it too', () => {
  const time = { now: START };
  const depot = depotAt(time);
  const id = delivered(depot, time);
  time.now = START + 5 * DAY;
  assert.equal(depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]).receivedAt, START + 5 * DAY);
  assert.deepEqual(depot.stock.movements('MUG-01').map(({ at }) => at), [START, START + 3 * 3_600_000, START + 5 * DAY]);
});

test('the 30 days for returns are counted with it', () => {
  const time = { now: START };
  const depot = depotAt(time);
  const id = delivered(depot, time);
  const arrived = time.now;
  time.now = arrived + 30 * DAY;
  depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]);
  time.now += 1;
  assert.throws(() => depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]), { code: 'conflict' });
});

test('the audit log uses it', () => {
  const time = { now: START };
  const depot = depotAt(time);
  const id = delivered(depot, time);
  const entries = depot.audit.list({ about: id });
  assert.ok(entries.length >= 6);
  assert.ok(entries.every(({ at }) => at >= START && at <= time.now));
  assert.equal(entries.at(0)!.at, time.now);
});

test('the day report puts them on the right day', () => {
  const time = { now: START };
  const depot = depotAt(time);
  const id = delivered(depot, time);
  time.now = START + 2 * DAY;
  depot.returns.receive(id, [{ sku: 'MUG-01', quantity: 1 }]);
  assert.deepEqual(depot.reports.days().map(({ day }) => day), ['2031-01-01', '2031-01-03']);
});

test('without a clock it uses the real time', () => {
  const before = Date.now();
  const depot = depotAt(null);
  const { placedAt } = depot.orders.get(place(depot));
  assert.ok(placedAt >= before && placedAt <= Date.now());
});

test('the other options still work', () => {
  const low: number[] = [];
  const subjects: string[] = [];
  const depot = new Depot({ lowAt: 48, send: ({ subject }) => subjects.push(subject), now: () => START });
  depot.bus.on('stock.low', ({ available }) => low.push(available));
  depot.catalog.add({ sku: 'MUG-01', name: 'Mug', price: 1_000, taxClass: 'standard', grams: 300 });
  depot.stock.receive('MUG-01', 50);
  depot.customers.add({ name: 'Ada', email: 'ada@example.com', country: 'AT' });
  place(depot);
  assert.deepEqual([low, subjects], [[46], ['We have your order O1']]);
});

test('no other file asks the computer for the time', () => {
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
  const guilty = files.filter((name) => {
    const code = readFileSync(new URL(name, src), 'utf8').replaceAll(/\/\*.*?\*\/|\/\/[^\n]*/gs, '');
    return /new Date\(\s*\)/.test(code) || (name !== 'depot.ts' && /Date\.now/.test(code));
  });
  assert.deepEqual(guilty, []);
});
