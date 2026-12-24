import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesByDay } from '../src/report.ts';

const dayOf = (at: string, shop: string) => salesByDay([{ at: new Date(at), cents: 1 }], shop)[0]!.day;

test('New York in summer', () => {
  assert.equal(dayOf('2026-07-02T04:30:00Z', 'nyc'), '2026-07-02');
  assert.equal(dayOf('2026-07-02T03:59:59Z', 'nyc'), '2026-07-01');
});

test('New York in winter', () => {
  assert.equal(dayOf('2026-01-15T04:59:59Z', 'nyc'), '2026-01-14');
  assert.equal(dayOf('2026-01-15T05:00:00Z', 'nyc'), '2026-01-15');
});

test('New York on the days the clock changes', () => {
  assert.equal(dayOf('2026-03-08T04:59:00Z', 'nyc'), '2026-03-07');
  assert.equal(dayOf('2026-03-09T03:59:00Z', 'nyc'), '2026-03-08');
  assert.equal(dayOf('2026-03-09T04:00:00Z', 'nyc'), '2026-03-09');
  assert.equal(dayOf('2026-11-01T04:00:00Z', 'nyc'), '2026-11-01');
  assert.equal(dayOf('2026-11-02T04:59:00Z', 'nyc'), '2026-11-01');
});

test('Auckland in both halves of the year', () => {
  assert.equal(dayOf('2026-01-15T11:00:00Z', 'akl'), '2026-01-16');
  assert.equal(dayOf('2026-07-15T11:59:00Z', 'akl'), '2026-07-15');
  assert.equal(dayOf('2026-07-15T12:00:00Z', 'akl'), '2026-07-16');
});

test('Kolkata, all year', () => {
  assert.equal(dayOf('2026-01-15T18:29:00Z', 'ccu'), '2026-01-15');
  assert.equal(dayOf('2026-07-15T18:30:00Z', 'ccu'), '2026-07-16');
});

test('totals over a clock change, with empty days', () => {
  const sales = ['2026-03-07T17:00:00Z', '2026-03-08T04:30:00Z', '2026-03-10T04:30:00Z'].map((at, n) => ({ at: new Date(at), cents: 10 ** n }));
  assert.deepEqual(salesByDay(sales, 'nyc'), [
    { day: '2026-03-07', cents: 11 },
    { day: '2026-03-08', cents: 0 },
    { day: '2026-03-09', cents: 0 },
    { day: '2026-03-10', cents: 100 },
  ]);
  assert.deepEqual(salesByDay([], 'nyc'), []);
});
