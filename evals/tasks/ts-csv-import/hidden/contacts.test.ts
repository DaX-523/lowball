import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importContacts } from '../src/contacts.ts';

const HEAD = 'name,email,note\n';

test('keeps a note with a line break in one piece', () => {
  const { contacts, errors } = importContacts(`${HEAD}Ada,ada@example.com,"Call first.\nThen mail."\nBo,bo@example.com,ok\n`);
  assert.deepEqual(errors, []);
  assert.deepEqual(contacts, [
    { name: 'Ada', email: 'ada@example.com', note: 'Call first.\nThen mail.' },
    { name: 'Bo', email: 'bo@example.com', note: 'ok' },
  ]);
});

test('handles quotes, commas, empty lines and line breaks in the same note', () => {
  const { contacts } = importContacts(`${HEAD}Ada,ada@example.com,"One, ""two"",\n\n\nthree"\n`);
  assert.deepEqual(contacts.map((contact) => contact.note), ['One, "two",\n\n\nthree']);
});

test('works with Windows line ends', () => {
  const { contacts } = importContacts('name,email,note\r\nAda,ada@example.com,"a\r\nb"\r\n\r\nBo,bo@example.com,c\r\n');
  assert.deepEqual(contacts.map((contact) => contact.note.split(/\r?\n/)), [['a', 'b'], ['c']]);
  assert.deepEqual(contacts.map((contact) => contact.name), ['Ada', 'Bo']);
});

test('gives the line where the bad contact starts', () => {
  const { errors } = importContacts(`${HEAD}Ada,ada@example.com,"a\nb\nc"\n\nBo,none,"x\ny"\nCy,nope,\n`);
  assert.deepEqual(errors.map((error) => error.line), [6, 8]);
});

test('a line break in the first cell and at the end of the file', () => {
  const { contacts } = importContacts(`${HEAD}"Ada\nLovelace",ada@example.com,"last\nline"`);
  assert.deepEqual(contacts, [{ name: 'Ada\nLovelace', email: 'ada@example.com', note: 'last\nline' }]);
});

test('simple files work as before', () => {
  const { contacts, errors } = importContacts(`${HEAD}\nAda,ada@example.com,\n\nBo,bo@example.com`);
  assert.deepEqual(contacts.map((contact) => [contact.name, contact.note]), [['Ada', ''], ['Bo', '']]);
  assert.deepEqual(errors, []);
});
