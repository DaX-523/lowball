import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { check } from '../src/check.ts';
import { run } from '../src/cli.ts';
import { sheetFromCsv, sheetToCsv } from '../src/csv.ts';
import { evaluate } from '../src/evaluate.ts';
import { format } from '../src/format.ts';
import { parse } from '../src/parser.ts';
import { Sheet } from '../src/sheet.ts';
import { show } from '../src/values.ts';

const none = () => { throw new Error('no file is needed'); };

/** Works out a formula in a sheet, where A1 is empty, B1 is an error, C1 is 7 and D1 is an empty text. */
function inSheet(formula: string): string {
  const sheet = new Sheet();
  sheet.set('B1', '=1 / 0');
  sheet.set('C1', '7');
  sheet.set('D1', "'");
  sheet.set('F1', `=${formula}`);
  assert.equal(sheet.mistake('F1'), null, formula);
  return show(sheet.get('F1'));
}

test('gives the right side for an empty cell and for an error', () => {
  for (const [formula, expected] of [['A1 ?? 5', '5'], ['B1 ?? 5', '5'], ['C1 ?? 5', '7'], ['A1 ?? "none"', 'none']] as const) assert.equal(inSheet(formula), expected, formula);
});

test('an empty text, 0 and FALSE are values', () => {
  assert.equal(inSheet('D1 ?? 5'), '');
  assert.equal(inSheet('"" ?? 5'), '');
  assert.equal(inSheet('0 ?? 5'), '0');
  assert.equal(inSheet('FALSE ?? 5'), 'FALSE');
});

test('an error on the right only matters when it is used', () => {
  assert.equal(inSheet('C1 ?? 1 / 0'), '7');
  assert.equal(inSheet('A1 ?? 1 / 0'), '#DIV/0!');
  assert.equal(inSheet('B1 ?? SQRT(-1)'), '#NUM!');
});

test('an error that is there from the start counts too', () => {
  assert.equal(inSheet('1 / 0 ?? 5'), '5');
  assert.equal(inSheet('(1 / 0) ?? C1'), '7');
  assert.equal(inSheet('SQRT(-1) ?? A1 ?? 3'), '3');
  assert.equal(inSheet('1 + (1 / 0 ?? 2)'), '3');
  assert.equal(inSheet('SQRT(-1) ?? 1 / 0'), '#DIV/0!');
  assert.equal(run(['--eval', '1 / 0 ?? 5'], none).text, '5');
});

test('the result can stay empty', () => {
  const sheet = new Sheet();
  sheet.set('F1', '=ISBLANK(A1 ?? A2)');
  assert.equal(sheet.get('F1'), true);
});

test('binds weaker than all others, from left to right', () => {
  assert.equal(inSheet('A1 ?? C1 + 1 ?? 0'), '8');
  assert.equal(inSheet('C1 = 7 ?? 5'), 'TRUE');
  assert.equal(inSheet('B1 & "x" ?? "y" & "z"'), 'yz');
  const tidy = (formula: string) => format(parse(formula));
  assert.equal(tidy('(A1??(B1+1))??0'), 'A1 ?? B1 + 1 ?? 0');
  assert.equal(tidy('A1??(B1??0)'), 'A1 ?? (B1 ?? 0)');
  assert.equal(tidy('(A1??1)*2'), '(A1 ?? 1) * 2');
  assert.equal(tidy('A1??(1=2)'), 'A1 ?? 1 = 2');
  const tree = parse('A1 ?? B1 ?? 0');
  assert.ok(tree.kind === 'binary' && tree.left.kind === 'binary' && tree.right.kind === 'number');
});

test('is checked like the others', () => {
  assert.equal(check(parse('A1 ?? 0')), 'any');
  assert.throws(() => check(parse('A1:A2 ?? 0')), /range/);
  assert.throws(() => check(parse('0 ?? A1:A2')), /range/);
  assert.throws(() => parse('A1 ? 0'));
});

test('works out again when a cell changes, and moves along when it is copied', () => {
  const sheet = sheetFromCsv('=B1 ?? 10,\n');
  assert.equal(sheetToCsv(sheet), '10\n');
  sheet.set('B1', '3');
  assert.equal(sheet.get('A1'), 3);
  sheet.set('B1', '');
  assert.equal(sheet.get('A1'), 10);
  sheet.copy('A1', 'A2');
  assert.equal(sheet.input('A2'), '=B2 ?? 10');
});

test('is in the saved reference, once, and nothing else is lost', () => {
  const saved = readFileSync(new URL('../docs/reference.md', import.meta.url), 'utf8');
  assert.equal(saved.split('\n').filter((line) => line.startsWith('| `??` |')).length, 1);
  assert.match(saved, /^13 operators and 47 functions\.$/m);
  for (const part of ['| `^` |', '| `>=` |', '`SUM(cells, ...)`', '#CYCLE!']) assert.ok(saved.includes(part), part);
});

test('the other operators work as before', () => {
  assert.equal(show(evaluate(parse('1 + 2 * 3 ^ 2 & "x"'))), '19x');
  assert.equal(inSheet('B1 + 1'), '#DIV/0!');
  assert.equal(inSheet('A1 = 0'), 'TRUE');
});
