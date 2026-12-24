import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesByDay } from '../src/report.ts';

test('uses the day in the shop, not the day in London', () => {
  const sales = [
    { at: new Date('2026-01-15T04:30:00Z'), cents: 500 },
    { at: new Date('2026-01-15T05:30:00Z'), cents: 700 },
  ];
  assert.deepEqual(salesByDay(sales, 'nyc'), [{ day: '2026-01-14', cents: 500 }, { day: '2026-01-15', cents: 700 }]);
});

test('lists days without sales', () => {
  const sales = [
    { at: new Date('2026-01-10T10:00:00Z'), cents: 100 },
    { at: new Date('2026-01-12T10:00:00Z'), cents: 200 },
  ];
  assert.deepEqual(salesByDay(sales, 'ccu').map((entry) => entry.cents), [100, 0, 200]);
});
