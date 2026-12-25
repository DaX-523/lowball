import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../src/cli.ts';
import { parseCsv, sheetFromCsv, sheetToCsv } from '../src/csv.ts';
import { Sheet } from '../src/sheet.ts';
import { show } from '../src/values.ts';

function sheetOf(cells: Record<string, string>) {
  const sheet = new Sheet();
  for (const [name, input] of Object.entries(cells)) sheet.set(name, input);
  const see = (name: string) => show(sheet.get(name));
  return { sheet, see };
}

test('reads what people type', () => {
  const { sheet } = sheetOf({ A1: '12', A2: ' 1.5 ', A3: '20%', A4: 'true', A5: "'12", A6: 'tea', A7: '-3e2' });
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'].map((name) => sheet.get(name)), [12, 1.5, 0.2, true, '12', 'tea', -300, null]);
});

test('works out what depends on a changed cell, in the right order', () => {
  const { sheet, see } = sheetOf({ C1: '=B1 + A1', B1: '=A1 * 2', D1: '=SUM(A1:C1)', A1: '5' });
  assert.deepEqual(['B1', 'C1', 'D1'].map(see), ['10', '15', '30']);
  sheet.set('A1', '1');
  assert.deepEqual(['B1', 'C1', 'D1'].map(see), ['2', '3', '6']);
  sheet.set('A1', '');
  assert.deepEqual(['B1', 'C1', 'D1'].map(see), ['0', '0', '0']);
  assert.equal(sheet.input('A1'), '');
});

test('finds circles, and gets over them', () => {
  const { sheet, see } = sheetOf({ A1: '=B1', B1: '=C1 + 1', C1: '=A1', D1: '=A1 + 1' });
  assert.deepEqual(['A1', 'B1', 'C1', 'D1'].map(see), ['#CYCLE!', '#CYCLE!', '#CYCLE!', '#CYCLE!']);
  sheet.set('C1', '4');
  assert.deepEqual(['A1', 'B1', 'C1', 'D1'].map(see), ['5', '5', '4', '6']);
  sheet.set('E1', '=E1');
  assert.equal(see('E1'), '#CYCLE!');
});

test('explains a formula that it cannot read', () => {
  const { sheet, see } = sheetOf({ A1: '=1 + SUMM(2)', B1: '=A1 & "x"' });
  assert.equal(see('A1'), '#NAME?');
  assert.equal(see('B1'), '#NAME?');
  assert.equal(sheet.mistake('A1'), 'Line 1, column 6: There is no function SUMM. Do you mean SUM?\n=1 + SUMM(2)\n     ^^^^');
  sheet.set('A1', '=1 + SUM(2)');
  assert.equal(sheet.mistake('A1'), null);
  assert.equal(see('B1'), '3x');
  sheet.set('A1', '=C1:C2');
  assert.match(sheet.mistake('A1')!, /one value, not a range/);
});

test('copies a formula, and its cells move along', () => {
  const { sheet, see } = sheetOf({ A1: '1', A2: '2', B1: '=A1 * $C$1', C1: '10', D3: '=SUM(A$1:A2)' });
  sheet.copy('B1', 'B2');
  assert.equal(sheet.input('B2'), '=A2 * $C$1');
  assert.equal(see('B2'), '20');
  sheet.copy('B1', 'A3');
  assert.equal(sheet.input('A3'), '=#REF! * $C$1');
  sheet.copy('D3', 'E5');
  assert.equal(sheet.input('E5'), '=SUM(B$1:B4)');
  sheet.copy('A1', 'F1');
  assert.equal(see('F1'), '1');
});

test('knows its size and goes through its cells in order', () => {
  const { sheet } = sheetOf({ C2: 'x', A1: '1', B3: '=A1' });
  assert.deepEqual(sheet.size(), { columns: 3, rows: 3 });
  assert.deepEqual([...sheet.cells()].map(({ name }) => name), ['A1', 'C2', 'B3']);
  assert.deepEqual(new Sheet().size(), { columns: 0, rows: 0 });
  assert.throws(() => sheet.set('A0', '1'), RangeError);
});

test('reads and writes CSV', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""\nd",\r\n1,2'), [['a', 'b, "c"\nd', ''], ['1', '2']]);
  const sheet = sheetFromCsv('name,price,gross\ntea,4,"=ROUND(B2 * 1.1, 2)"\nmug,12.5,"=ROUND(B3 * 1.2, 2)"\n,,=SUM(C2:C3)\n');
  assert.equal(sheetToCsv(sheet), 'name,price,gross\ntea,4,4.4\nmug,12.5,15\n,,19.4\n');
  assert.match(sheetToCsv(sheet, 'inputs'), /"=ROUND\(B2 \* 1\.1, 2\)"/);
});

test('the command line prints values, tidy formulas and mistakes', () => {
  const file = 'price,2\ntotal,=B1 * 3\nbad,=B1 *\n';
  const sheet = run(['prices.csv'], () => file);
  assert.equal(sheet.ok, false);
  assert.match(sheet.text, /^price,2\ntotal,6\nbad,#NAME\?\n\nB3: Line 1, column 6: The formula ends too early/);
  assert.match(run(['--table', 'prices.csv'], () => file).text, /^ +A +B\n1  price +2\n2  total +6\n/);
  const none = () => { throw new Error('no file is needed'); };
  assert.deepEqual(run(['--tidy', '=sum(a1:a3)*2'], none), { text: 'SUM(A1:A3) * 2', ok: true });
  assert.deepEqual(run(['--eval', '1/4'], none), { text: '0.25', ok: true });
  assert.equal(run(['--eval', '1/'], none).ok, false);
  assert.match(run([], none).text, /^Use it like this/);
});
