import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Node } from '../src/ast.ts';
import { evaluate } from '../src/evaluate.ts';
import { format } from '../src/format.ts';
import { OPERATORS } from '../src/operators.ts';
import { parse } from '../src/parser.ts';
import { simplify } from '../src/simplify.ts';
import { error, type Scalar } from '../src/values.ts';
import { cellsOf, result } from './helpers.ts';

test('works with numbers', () => {
  assert.equal(result('1 + 2 * 3'), '7');
  assert.equal(result('0.1 + 0.2'), '0.3');
  assert.equal(result('2 ^ 3 ^ 2'), '512');
  assert.equal(result('-2 ^ 2'), '-4');
  assert.equal(result('200 * 5%'), '10');
  assert.equal(result('A1 + 1', { A1: '41' }), '42');
  assert.equal(result('A1 + 1'), '1');
  assert.equal(result('TRUE + TRUE'), '2');
});

test('gives errors as values', () => {
  assert.equal(result('1 / 0'), '#DIV/0!');
  assert.equal(result('"a" + 1'), '#VALUE!');
  assert.equal(result('10 ^ 400'), '#NUM!');
  assert.equal(result('1 + A1', { A1: error('#N/A') }), '#N/A');
  assert.equal(result('A1 + 1 / 0', { A1: error('#N/A') }), '#N/A');
  assert.equal(result('A1 & "x"', { A1: error('#REF!') }), '#REF!');
});

test('compares values', () => {
  assert.equal(result('"Tea" = "tea"'), 'TRUE');
  assert.equal(result('A1 = 0'), 'TRUE');
  assert.equal(result('A1 = ""'), 'TRUE');
  assert.equal(result('"10" > 9'), 'TRUE');
  assert.equal(result('2 <= 2'), 'TRUE');
  assert.equal(result('"a" <> "b"'), 'TRUE');
  assert.equal(result('TRUE > "z"'), 'TRUE');
});

test('puts texts together', () => {
  assert.equal(result('A1 & " " & 1.50', { A1: 'cost' }), 'cost 1.5');
  assert.equal(result('TRUE & A1'), 'TRUE');
});

test('IF and IFERROR work out only what they need', () => {
  assert.equal(result('IF(TRUE, 1, 1 / 0)'), '1');
  assert.equal(result('IF(FALSE, 1 / 0, 2)'), '2');
  assert.equal(result('IF(FALSE, 1)'), 'FALSE');
  assert.equal(result('IF(1 / 0, 1, 2)'), '#DIV/0!');
  assert.equal(result('IFERROR(1 / 0, "none")'), 'none');
  assert.equal(result('IFERROR(5, 1 / 0)'), '5');
});

/** Values of every sort, as text for a formula. The cells are empty, an error, a number and a text. */
const OPERANDS = ['0', '2', '"a"', '""', 'TRUE', '(1 / 0)', '-3', 'A1', 'B1', 'C1', 'D1'];
const VALUES: Record<string, Scalar> = { B1: error('#N/A'), C1: 7, D1: 'tea' };

test('the smaller tree gives the same value, for every operator and every sort of value', () => {
  const cells = cellsOf(VALUES);
  for (const { symbol } of OPERATORS) {
    for (const left of OPERANDS) {
      for (const right of OPERANDS) {
        const tree = parse(`${left} ${symbol} ${right}`);
        assert.deepEqual(evaluate(simplify(tree), cells), evaluate(tree, cells), format(tree));
      }
    }
  }
});

test('makes the tree smaller where it can', () => {
  const small = (source: string) => format(simplify(parse(source)));
  assert.equal(small('A1 * (60 * 60 * 24)'), 'A1 * 86400');
  assert.equal(small('ROUND(1.234, 2) + A1'), '1.23 + A1');
  assert.equal(small('UPPER("a") & A1'), '"A" & A1');
  assert.equal(small('1 / 0 + A1'), '#DIV/0!');
  assert.equal(small('A1 + 1 / 0'), 'A1 + #DIV/0!');
  assert.equal(small('TODAY() + 1'), 'TODAY() + 1');
  assert.equal(small('SUM(A1:A3)'), 'SUM(A1:A3)');
});

test('does not change the tree it gets', () => {
  const tree = parse('A1 + 2 * 3');
  const before = JSON.stringify(tree);
  const small: Node = simplify(tree);
  assert.equal(JSON.stringify(tree), before);
  assert.notEqual(JSON.stringify(small), before);
});
