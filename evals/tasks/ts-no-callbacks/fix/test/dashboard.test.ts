import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dashboard } from '../src/dashboard.ts';
import type { Store } from '../src/store.ts';

const data: Record<string, unknown> = {
  'user:1': { id: 1, name: 'Ada' },
  'user:2': { id: 2, name: 'Bo' },
  'orders:1': [{ cents: 500 }, { cents: 250 }],
};
const store: Store = { get: (key, done) => setImmediate(() => done(null, data[key])), log: () => {} };

test('shows what each user has spent', async () => {
  assert.deepEqual(await dashboard(store, [2, 1]), [
    { name: 'Bo', orders: 0, cents: 0 },
    { name: 'Ada', orders: 2, cents: 750 },
  ]);
});

test('says which user is missing', async () => {
  await assert.rejects(dashboard(store, [1, 9]), { message: 'There is no user 9' });
});
