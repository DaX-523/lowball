import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../src/check.ts';
import { explain, FormulaError, positionOf } from '../src/errors.ts';
import { closest, FUNCTIONS } from '../src/functions/index.ts';
import { OPERATORS } from '../src/operators.ts';
import { parse } from '../src/parser.ts';

const type = (source: string) => check(parse(source));

test('knows what a formula gives', () => {
  assert.equal(type('1 + 2'), 'number');
  assert.equal(type('A1 & 2'), 'text');
  assert.equal(type('A1 > 2'), 'boolean');
  assert.equal(type('A1'), 'any');
  assert.equal(type('A1:B2'), 'grid');
  assert.equal(type('IF(A1, 1, "a")'), 'any');
  assert.equal(type('-A1%'), 'number');
});

test('every operator needs single values', () => {
  for (const { symbol } of OPERATORS) {
    assert.throws(() => type(`A1:A2 ${symbol} 1`), /A range does not fit here/, symbol);
    assert.throws(() => type(`1 ${symbol} A1:A2`), /A range does not fit here/, symbol);
  }
});

test('finds functions that do not exist, and guesses which one was meant', () => {
  assert.throws(() => type('1 + SUMM(A1)'), { message: 'There is no function SUMM. Do you mean SUM?', start: 4, end: 8 });
  assert.throws(() => type('XYZZY(A1)'), { message: 'There is no function XYZZY' });
  assert.equal(closest('AVERGE'), 'AVERAGE');
});

test('counts the arguments', () => {
  assert.throws(() => type('ROUND()'), { message: 'Use it like this: ROUND(value, [digits])' });
  assert.throws(() => type('ROUND(1, 2, 3)'), /Use it like this/);
  assert.throws(() => type('PI(1)'), { message: 'Use it like this: PI()' });
  assert.throws(() => type('SUM()'), { message: 'Use it like this: SUM(cells, ...)' });
  assert.equal(type('SUM(1, 2, 3, A1:A9)'), 'number');
});

test('the example of every function is right', () => {
  for (const { name, example } of FUNCTIONS) assert.doesNotThrow(() => type(example), name);
});

test('shows a mistake with a line, a column and a marker', () => {
  const source = 'SUM(1,\n  2 + ,\n  3)';
  let mistake: unknown;
  try {
    parse(source);
  } catch (error) {
    mistake = error;
  }
  assert.ok(mistake instanceof FormulaError);
  assert.deepEqual(positionOf(source, mistake.start), { line: 2, column: 7 });
  assert.equal(explain(source, mistake), 'Line 2, column 7: Expected a value, not ","\n  2 + ,\n      ^');
});

test('the marker is as long as the mistake, but stays on its line', () => {
  assert.equal(explain('1 + SUMM(2)', new FormulaError('No', 4, 8)), 'Line 1, column 5: No\n1 + SUMM(2)\n    ^^^^');
  assert.equal(explain('"open\nmore', new FormulaError('No', 0, 10)), 'Line 1, column 1: No\n"open\n^^^^^');
});
