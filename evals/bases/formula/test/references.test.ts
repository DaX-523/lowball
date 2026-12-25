import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnName, type CellRef } from '../src/ast.ts';
import { format } from '../src/format.ts';
import { parse } from '../src/parser.ts';
import { cellsIn, referencesOf, shift } from '../src/references.ts';

const names = (keys: Iterable<string>) => [...keys].map((key) => {
  const [column, row] = key.split(':').map(Number) as [number, number];
  return `${columnName(column)}${row}`;
}).sort();
const ref = (column: number, row: number): CellRef => ({ column, row, fixedColumn: false, fixedRow: false });

test('finds every cell that a formula reads', () => {
  assert.deepEqual(names(referencesOf(parse('A1 + SUM(B1:C2, $A$1) * -D4%'))), ['A1', 'B1', 'B2', 'C1', 'C2', 'D4']);
  assert.deepEqual(names(referencesOf(parse('1 + 2'))), []);
  assert.deepEqual(names(referencesOf(parse('IF(A1, B1, C1)'))), ['A1', 'B1', 'C1']);
});

test('goes through a range row by row', () => {
  assert.deepEqual([...cellsIn(ref(1, 1), ref(2, 2))].map(({ column, row }) => [column, row]), [[1, 1], [2, 1], [1, 2], [2, 2]]);
});

test('moves cells along, but not the fixed ones', () => {
  const moved = (source: string, columns: number, rows: number) => format(shift(parse(source), columns, rows));
  assert.equal(moved('A1 + $A1 + A$1 + $A$1', 1, 2), 'B3 + $A3 + B$1 + $A$1');
  assert.equal(moved('SUM(A1:B2) & -C3%', 0, 1), 'SUM(A2:B3) & -C4%');
  assert.equal(moved('B2 * 2', -1, 0), 'A2 * 2');
  assert.equal(moved('B2 * 2', -2, 0), '#REF! * 2');
  assert.equal(moved('SUM(A2:B3)', 0, -2), 'SUM(#REF!)');
});

test('a copied formula reads other cells, and its tidy text can be read again', () => {
  for (const source of ['A1 + B2 * 2', 'SUM($A1:$B2)', 'IF(A1 > 1, -B1, C1 & "x")', '(A1 - B1) - (C1 - D1)']) {
    const copy = shift(parse(source), 3, 4);
    assert.equal(format(parse(format(copy))), format(copy), source);
    assert.notDeepEqual(names(referencesOf(copy)), names(referencesOf(parse(source))), source);
    assert.equal(format(shift(copy, -3, -4)), format(parse(source)), source);
  }
});
