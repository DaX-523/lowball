import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPERATORS } from '../src/operators.ts';
import { tokenize } from '../src/tokens.ts';

const values = (source: string) => tokenize(source).slice(0, -1).map((token) => ('value' in token ? token.value : ''));

test('cuts a formula into tokens', () => {
  assert.deepEqual(values('ROUND(A1*1.5, 2)'), ['ROUND', '(', 'A1', '*', 1.5, ',', 2, ')']);
  assert.deepEqual(values('$A$1:B2'), ['$A$1', ':', 'B2']);
  assert.deepEqual(values('.5+5.+1e3'), [0.5, '+', 5, '+', 1000]);
  assert.deepEqual(values('"say ""hi"""&A1'), ['say "hi"', '&', 'A1']);
});

test('knows every operator as one token', () => {
  for (const { symbol } of OPERATORS) assert.deepEqual(values(`1${symbol}2`), [1, symbol, 2], symbol);
});

test('leaves out spaces, line breaks and comments', () => {
  assert.deepEqual(values(' 1 /* one */ +\n\t2 /* a\nlong one */'), [1, '+', 2]);
});

test('says where a token is', () => {
  const source = 'A1 + /* tax */ "b"';
  const places = tokenize(source).map(({ start, end }) => source.slice(start, end));
  assert.deepEqual(places, ['A1', '+', '"b"', '']);
});

test('refuses what has no meaning', () => {
  assert.throws(() => tokenize('1 # 2'), { message: '"#" has no meaning here', start: 2 });
  assert.throws(() => tokenize('"open'), { message: /no closing/, start: 0, end: 5 });
  assert.throws(() => tokenize('1 /* open'), { message: /no end/, start: 2 });
});
