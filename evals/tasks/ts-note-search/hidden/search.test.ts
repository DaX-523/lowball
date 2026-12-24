import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../src/notes.ts';
import { searchNotes } from '../src/search.ts';

const notes: Note[] = [
  { id: 1, title: 'Release plan', body: 'Draft. Ship the new editor in May.', tags: ['Work', 'release'], changedAt: 10 },
  { id: 2, title: 'Editor', body: 'The new and shiny editor. To do: undo.', tags: ['work'], changedAt: 40 },
  { id: 3, title: 'Garden', body: 'Plan the new beds, to do in May', tags: ['home'], changedAt: 30 },
  { id: 4, title: 'Homework', body: 'tag:work is not my tag', tags: ['homework'], changedAt: 20 },
];
const find = (query: string) => searchNotes(notes, query).map((note) => note.id);

test('finds an exact phrase', () => {
  assert.deepEqual(find('"new editor"'), [1]);
  assert.deepEqual(find('"TO DO"'), [2, 3]);
  assert.deepEqual(find('new editor'), [2, 1]);
});

test('finds a tag, and only the whole tag', () => {
  assert.deepEqual(find('tag:work'), [2, 1]);
  assert.deepEqual(find('tag:WORK'), [2, 1]);
  assert.deepEqual(find('tag:home'), [3]);
  assert.deepEqual(find('tag:nothing'), []);
});

test('leaves out words, phrases and tags', () => {
  assert.deepEqual(find('-draft'), [2, 3, 4]);
  assert.deepEqual(find('-"to do"'), [4, 1]);
  assert.deepEqual(find('-tag:work'), [3, 4]);
});

test('all parts must fit', () => {
  assert.deepEqual(find('tag:work new -"new editor"'), [2]);
  assert.deepEqual(find('may "to do" -tag:work plan'), [3]);
  assert.deepEqual(find('tag:work tag:release'), [1]);
});

test('an open quote goes on to the end', () => {
  assert.deepEqual(find('plan "to do in'), [3]);
  assert.deepEqual(find('-"to do'), [4, 1]);
});

test('ignores empty parts', () => {
  for (const query of ['', '  ', '-', 'tag:', '""', '-tag:', '-""', '- tag: ""']) assert.deepEqual(find(query), [2, 3, 4, 1], query);
  assert.deepEqual(find('garden - '), [3]);
});

test('a minus inside a word is part of the word', () => {
  const extra = { id: 5, title: 'Check-in', body: '', tags: [], changedAt: 50 };
  assert.deepEqual(searchNotes([...notes, extra], 'check-in').map((note) => note.id), [5]);
});

test('does not change the list it is given', () => {
  const copy = [...notes];
  find('tag:work');
  assert.deepEqual(notes, copy);
});
