import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as dashboards from '../src/dashboard.ts';
import * as users from '../src/users.ts';

type Done = (error: Error | null, value?: unknown) => void;

const DATA: Record<string, unknown> = {
  'user:1': { id: 1, name: 'Ada' },
  'user:2': { id: 2, name: 'Bo' },
  'user:3': { id: 3, name: 'Cy' },
  'orders:1': [{ cents: 500 }, { cents: 250 }],
  'orders:3': [{ cents: 1 }],
};

/** Later users answer sooner, so results only keep their order if the code takes care of it. */
function makeStore(broken: string[] = []) {
  const asked: string[] = [];
  const lines: string[] = [];
  const store = {
    get(key: string, done: Done) {
      asked.push(key);
      const answer = () => (broken.includes(key) ? done(new Error('disk full')) : done(null, DATA[key]));
      setTimeout(answer, 20 - 5 * Number(key.split(':')[1]));
    },
    log: (line: string) => void lines.push(line),
  };
  return { store, asked, lines };
}

// The old functions need a callback and would throw much later without one, outside of any test.
const call = (name: string, fn: unknown, ...args: unknown[]): Promise<unknown> => {
  assert.equal(typeof fn, 'function', name);
  assert.ok((fn as Function).length <= args.length, `${name} still takes a callback`);
  const result = (fn as (...args: unknown[]) => unknown)(...args);
  assert.ok(result instanceof Promise, `${name} does not give a promise`);
  return result;
};
const dashboard = (store: unknown, ids: number[]) => call('dashboard', dashboards.dashboard, store, ids);
const getUser = (store: unknown, id: number) => call('getUser', users.getUser, store, id);
const getOrders = (store: unknown, id: number) => call('getOrders', users.getOrders, store, id);

test('getUser and getOrders give promises', async () => {
  const { store } = makeStore();
  assert.deepEqual(await getUser(store, 1), { id: 1, name: 'Ada' });
  assert.deepEqual(await getOrders(store, 3), [{ cents: 1 }]);
  assert.deepEqual(await getOrders(store, 2), []);
});

test('the rows come in the order of the ids', async () => {
  const { store, lines } = makeStore();
  assert.deepEqual(await dashboard(store, [1, 3, 2]), [
    { name: 'Ada', orders: 2, cents: 750 },
    { name: 'Cy', orders: 1, cents: 1 },
    { name: 'Bo', orders: 0, cents: 0 },
  ]);
  assert.deepEqual(lines, ['dashboard: 3 users']);
});

test('all users are loaded at the same time', async () => {
  const { store, asked } = makeStore();
  const rows = dashboard(store, [1, 2, 3]);
  await Promise.resolve();
  assert.deepEqual(asked, ['user:1', 'user:2', 'user:3']);
  await rows;
});

test('the error messages are the same', async () => {
  await assert.rejects(getUser(makeStore().store, 9), { message: 'There is no user 9' });
  await assert.rejects(getUser(makeStore(['user:1']).store, 1), { message: 'Could not load user 1: disk full' });
  await assert.rejects(getOrders(makeStore(['orders:1']).store, 1), { message: 'Could not load the orders of user 1: disk full' });
});

test('nothing is logged when something fails', async () => {
  for (const broken of ['user:2', 'orders:2']) {
    const { store, lines } = makeStore([broken]);
    await assert.rejects(dashboard(store, [1, 2, 3]), /disk full/);
    assert.deepEqual(lines, []);
  }
});

test('no users is not an error', async () => {
  const { store, lines } = makeStore();
  assert.deepEqual(await dashboard(store, []), []);
  assert.deepEqual(lines, ['dashboard: 0 users']);
});
