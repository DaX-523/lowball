import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from '../src/store.js';

const START = 1_700_000_000_000;

test('a new session belongs to the user who logged in', () => {
  const store = createStore();
  assert.equal(store.userFor(store.login('ana', START), START), 'ana');
});

test('a session is still open after ten quiet minutes', () => {
  const store = createStore({ timeoutMinutes: 30 });
  const token = store.login('ana', START);
  assert.equal(store.userFor(token, START + 10 * 60 * 1000), 'ana');
});

test('an unknown token has no user', () => {
  assert.equal(createStore().userFor('nope', START), null);
});
