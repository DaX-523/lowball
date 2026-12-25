import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Node } from '../src/ast.ts';
import { columnName, columnNumber, readRef } from '../src/ast.ts';
import { format } from '../src/format.ts';
import { OPERATORS } from '../src/operators.ts';
import { parse } from '../src/parser.ts';

/** The tree with a bracket around everything. */
function brackets(node: Node): string {
  switch (node.kind) {
    case 'binary': return `(${brackets(node.left)}${node.operator}${brackets(node.right)})`;
    case 'negate': return `(-${brackets(node.operand)})`;
    case 'percent': return `(${brackets(node.operand)}%)`;
    default: return format(node);
  }
}
const tree = (source: string) => brackets(parse(source));

test('knows what binds tighter', () => {
  assert.equal(tree('1+2*3'), '(1+(2*3))');
  assert.equal(tree('1-2-3'), '((1-2)-3)');
  assert.equal(tree('2^3^2'), '(2^(3^2))');
  assert.equal(tree('-2^2'), '(-(2^2))');
  assert.equal(tree('-2*3'), '((-2)*3)');
  assert.equal(tree('2^-3'), '(2^(-3))');
  assert.equal(tree('50%*2'), '((50%)*2)');
  assert.equal(tree('1+2&3=4'), '(((1+2)&3)=4)');
  assert.equal(tree('(1+2)*3'), '((1+2)*3)');
});

test('reads cells, ranges and calls', () => {
  const range = parse('c3:$A$1');
  assert.equal(range.kind, 'range');
  assert.equal(format(range), '$A$1:C3');
  assert.equal(format(parse('sum( a1:b2 ,true)')), 'SUM(A1:B2, TRUE)');
  assert.equal(format(parse('PI()')), 'PI()');
});

test('writes only the brackets that are needed', () => {
  for (const [source, tidy] of [
    ['((1+2))*3', '(1 + 2) * 3'], ['1+(2*3)', '1 + 2 * 3'], ['1-(2-3)', '1 - (2 - 3)'], ['(1-2)-3', '1 - 2 - 3'],
    ['(2^3)^2', '(2 ^ 3) ^ 2'], ['2^(3^2)', '2 ^ 3 ^ 2'], ['-(1+2)', '-(1 + 2)'], ['(-1)%', '(-1)%'], ['"a""b"', '"a""b"'],
  ] as const) assert.equal(format(parse(source)), tidy);
});

test('tidy text gives the same tree again, for every pair of operators', () => {
  for (const { symbol: a } of OPERATORS) {
    for (const { symbol: b } of OPERATORS) {
      for (const source of [`(A1 ${a} B1) ${b} C1`, `A1 ${a} (B1 ${b} C1)`, `A1 ${a} B1 ${b} C1`, `-A1 ${a} (-B1) ${b} C1%`]) {
        assert.equal(tree(format(parse(source))), tree(source), source);
      }
    }
  }
});

test('says what is wrong, and where', () => {
  for (const [source, message, start] of [
    ['', /ends too early/, 0], ['1 +', /ends too early/, 3], ['1 2', /should end before "2"/, 2], ['(1 + 2', /never closed/, 0],
    ['SUM(1, 2', /never closed/, 3], ['* 2', /Expected a value, not "\*"/, 0], ['total + 1', /"total" is not a cell/, 0], ['A1:5', /range needs a cell/, 3],
    ['ZZZ1', /not a cell/, 0], ['A10001', /not a cell/, 0],
  ] as const) assert.throws(() => parse(source), { message, start }, source);
  assert.throws(() => parse('('.repeat(200)), /nested too deep/);
});

test('counts columns like other spreadsheets', () => {
  for (const [number, name] of [[1, 'A'], [26, 'Z'], [27, 'AA'], [52, 'AZ'], [53, 'BA'], [702, 'ZZ']] as const) {
    assert.equal(columnName(number), name);
    assert.equal(columnNumber(name), number);
  }
  assert.equal(readRef('A0'), null);
  assert.deepEqual(readRef('$b7'), { column: 2, row: 7, fixedColumn: true, fixedRow: false });
});
