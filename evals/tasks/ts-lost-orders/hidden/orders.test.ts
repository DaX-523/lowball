import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listOrders } from '../src/orders.ts';
import { OrderStore } from '../src/store.ts';

const TIMES = [5, 5, 5, 5, 9, 9, 1, 1, 1, 7, 5, 2];

function storeWith(times: number[]): OrderStore {
  const store = new OrderStore();
  times.forEach((time, n) => store.add({ id: `o${n}`, customer: 'Ada', createdAt: time * 1000 }));
  return store;
}

/** Goes through all pages. `between` runs after each page. */
function walk(store: OrderStore, limit: number, between: (page: number, ids: string[]) => void = () => {}) {
  const seen = [];
  let cursor: string | undefined;
  for (let page = 1; page < 200; page++) {
    const { orders, next } = listOrders(store, cursor === undefined ? { limit } : { limit, cursor });
    assert.ok(orders.length <= limit);
    seen.push(...orders);
    if (next === null) return seen;
    between(page, orders.map((order) => order.id));
    cursor = next;
  }
  throw new Error('The pages never end');
}

const ids = (orders: Array<{ id: string }>) => orders.map((order) => order.id).sort();
const all = TIMES.map((_time, n) => `o${n}`).sort();

test('shows every order once, for any page size', () => {
  for (let limit = 1; limit <= 13; limit++) assert.deepEqual(ids(walk(storeWith(TIMES), limit)), all, `limit ${limit}`);
});

test('works when all orders have the same time', () => {
  assert.equal(new Set(ids(walk(storeWith(Array(25).fill(3)), 10))).size, 25);
});

test('keeps newest first', () => {
  const times = walk(storeWith(TIMES), 3).map((order) => order.createdAt);
  assert.deepEqual(times, times.toSorted((a, b) => b - a));
});

test('is not disturbed by new orders', () => {
  const store = storeWith(TIMES);
  const seen = walk(store, 2, (page) => store.add({ id: `new${page}`, customer: 'Bo', createdAt: 90_000 + page }));
  assert.deepEqual(ids(seen), all);
});

test('is not disturbed when the last order of a page is deleted', () => {
  const store = storeWith(TIMES);
  assert.deepEqual(ids(walk(store, 2, (_page, page) => store.remove(page.at(-1)!))), all);
});

test('still refuses a bad cursor and a bad limit', () => {
  const store = storeWith(TIMES);
  assert.throws(() => listOrders(store, { cursor: 'nonsense' }), /Bad cursor/);
  assert.throws(() => listOrders(store, { limit: 0 }), RangeError);
  assert.throws(() => listOrders(store, { limit: 101 }), RangeError);
});
