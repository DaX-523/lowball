import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor } from '../src/editor.ts';

test('inserts and removes text', () => {
  const editor = new Editor({ text: 'Hello' });
  editor.insert(5, ' world');
  editor.remove(0, 1);
  editor.insert(0, 'J');
  assert.equal(editor.text, 'Jello world');
});

test('calls onChange after a change, and only then', () => {
  const seen: string[] = [];
  const editor = new Editor({ onChange: (text) => seen.push(text) });
  editor.insert(0, 'a');
  editor.insert(0, '');
  assert.deepEqual(seen, ['a']);
  assert.throws(() => editor.insert(9, 'x'), RangeError);
});
