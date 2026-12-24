import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor } from '../src/editor.ts';

const type = (editor: Editor, at: number, text: string) => [...text].forEach((char, n) => editor.insert(at + n, char));

test('undoes and redoes inserts and removals in order', () => {
  const editor = new Editor({ text: 'one two' });
  editor.remove(0, 4);
  editor.insert(3, ' three');
  assert.equal(editor.undo(), true);
  assert.equal(editor.text, 'two');
  assert.equal(editor.undo(), true);
  assert.equal(editor.text, 'one two');
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.equal(editor.redo(), true);
  assert.equal(editor.text, 'two three');
  assert.equal(editor.redo(), false);
});

test('says if there is something to undo or redo', () => {
  const editor = new Editor();
  assert.deepEqual([editor.canUndo, editor.canRedo], [false, false]);
  editor.insert(0, 'hello');
  assert.deepEqual([editor.canUndo, editor.canRedo], [true, false]);
  editor.undo();
  assert.deepEqual([editor.canUndo, editor.canRedo], [false, true]);
});

test('typing is one step', () => {
  const editor = new Editor({ text: '()' });
  type(editor, 1, 'abc');
  assert.equal(editor.text, '(abc)');
  editor.undo();
  assert.equal(editor.text, '()');
  editor.redo();
  assert.equal(editor.text, '(abc)');
});

test('typing in another place, a longer text or a removal starts a new step', () => {
  const editor = new Editor();
  type(editor, 0, 'ab');
  editor.insert(0, 'x');
  editor.insert(3, 'long');
  editor.insert(7, 'y');
  editor.remove(7, 8);
  editor.insert(7, 'z');
  const texts = [];
  while (editor.undo()) texts.push(editor.text);
  assert.deepEqual(texts, ['xablong', 'xablongy', 'xablong', 'xab', 'ab', '']);
});

test('typing after an undo or a redo is a new step', () => {
  const editor = new Editor();
  type(editor, 0, 'ab');
  editor.undo();
  editor.redo();
  editor.insert(2, 'c');
  editor.undo();
  assert.equal(editor.text, 'ab');
});

test('a new edit throws away the redo, an empty one does not', () => {
  const editor = new Editor({ text: 'a' });
  editor.insert(1, 'bcd');
  editor.undo();
  editor.insert(0, '');
  editor.remove(1, 1);
  assert.equal(editor.canRedo, true);
  editor.insert(0, 'z');
  assert.equal(editor.canRedo, false);
  assert.equal(editor.redo(), false);
  assert.equal(editor.text, 'za');
});

test('remembers 100 steps', () => {
  const editor = new Editor();
  for (let n = 0; n < 130; n++) editor.insert(0, 'ab');
  let count = 0;
  while (editor.undo()) count++;
  assert.equal(count, 100);
  assert.equal(editor.text.length, 60);
});

test('calls onChange for undo and redo, but not when there is nothing to do', () => {
  const seen: string[] = [];
  const editor = new Editor({ onChange: (text) => seen.push(text) });
  editor.insert(0, 'hey');
  editor.undo();
  editor.undo();
  editor.redo();
  editor.redo();
  assert.deepEqual(seen, ['hey', '', 'hey']);
});
