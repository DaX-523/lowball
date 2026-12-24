import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../src/notes.ts';
import { searchNotes } from '../src/search.ts';

const notes: Note[] = [
  { id: 1, title: 'Shopping', body: 'Milk and bread', tags: ['home'], changedAt: 1 },
  { id: 2, title: 'Plan', body: 'Bread recipe for the team lunch', tags: ['work', 'food'], changedAt: 3 },
  { id: 3, title: 'Ideas', body: 'Nothing yet', tags: [], changedAt: 2 },
];
const find = (query: string) => searchNotes(notes, query).map((note) => note.id);

test('finds notes that have every word', () => {
  assert.deepEqual(find('bread'), [2, 1]);
  assert.deepEqual(find('BREAD milk'), [1]);
  assert.deepEqual(find('bread cheese'), []);
});

test('an empty query finds everything, last changed first', () => {
  assert.deepEqual(find('  '), [2, 3, 1]);
});
