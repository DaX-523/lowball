import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listOrders } from '../src/orders.ts';
import { OrderStore } from '../src/store.ts';

function storeWith(count: number): OrderStore {
  const store = new OrderStore();
  for (let n = 1; n <= count; n++) store.add({ id: `o${n}`, customer: 'Ada', createdAt: n * 1000 });
  return store;
}

test('shows the newest orders first', () => {
  const { orders } = listOrders(storeWith(5), { limit: 2 });
  assert.deepEqual(orders.map((order) => order.id), ['o5', 'o4']);
});

test('goes on where the last page stopped', () => {
  const store = storeWith(3);
  const first = listOrders(store, { limit: 2 });
  const second = listOrders(store, { limit: 2, cursor: first.next! });
  assert.deepEqual(second.orders.map((order) => order.id), ['o1']);
  assert.equal(second.next, null);
});
