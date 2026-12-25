import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sheetFromCsv } from '../src/csv.ts';
import { highlight } from '../src/highlight.ts';
import { OPERATORS } from '../src/operators.ts';
import { table } from '../src/table.ts';

const colours = (source: string) => highlight(source).filter(({ text }) => text.trim() !== '').map(({ text, colour }) => `${text}=${colour}`);

test('gives every part of a formula a colour', () => {
  assert.deepEqual(colours('ROUND(A1, 2) & "x"'), ['ROUND=function', '(=plain', 'A1=cell', ',=plain', '2=number', ')=plain', '&=operator', '"x"=text']);
  assert.deepEqual(colours('true + total'), ['true=number', '+=operator', 'total=mistake']);
  assert.deepEqual(colours('1 /* one */ + 2'), ['1=number', ' /* one */ =comment', '+=operator', '2=number']);
  for (const { symbol } of OPERATORS) assert.deepEqual(colours(`1 ${symbol} 2`), ['1=number', `${symbol}=operator`, '2=number']);
});

test('never loses a letter, even in a formula that is not finished', () => {
  for (const source of ['', '  ', 'SUM(A1:B2', 'A1 & "open', '1 + # + 2', '/* open', 'A1 /* a */ /* b */']) {
    assert.equal(highlight(source).map(({ text }) => text).join(''), source);
  }
  assert.deepEqual(colours('A1 & "open'), ['A1=cell', '&=operator', '"open=mistake']);
});

test('prints a sheet with straight columns', () => {
  const sheet = sheetFromCsv('name,price\ntea,4\n"a very, very long name of a mug",=B2 / 0\n');
  assert.equal(table(sheet, { maxWidth: 12 }), [
    '   A             B',
    '1  name          price',
    '2  tea                 4',
    '3  a very, ver…  #DIV/0!',
  ].join('\n'));
  assert.equal(table(sheetFromCsv('a,1\nbb,22\n'), { headers: false }), 'a    1\nbb  22');
  assert.equal(table(sheetFromCsv('')), '');
});
