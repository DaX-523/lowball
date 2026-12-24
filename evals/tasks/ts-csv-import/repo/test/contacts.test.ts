import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importContacts } from '../src/contacts.ts';

test('imports contacts, with quotes and commas in a cell', () => {
  const { contacts, errors } = importContacts('name,email,note\nAda,ada@example.com,"Likes ""tea"", not coffee"\n');
  assert.deepEqual(contacts, [{ name: 'Ada', email: 'ada@example.com', note: 'Likes "tea", not coffee' }]);
  assert.deepEqual(errors, []);
});

test('lists contacts without an email', () => {
  const { contacts, errors } = importContacts('name,email,note\n\nBo,none,\nCy,cy@example.com,\n');
  assert.equal(contacts.length, 1);
  assert.deepEqual(errors, [{ line: 3, problem: '"none" is not an email address' }]);
});
