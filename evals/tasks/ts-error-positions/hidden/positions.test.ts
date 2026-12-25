import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../src/check.ts';
import { run } from '../src/cli.ts';
import { explain, FormulaError } from '../src/errors.ts';
import { highlight } from '../src/highlight.ts';
import { parse } from '../src/parser.ts';
import { Sheet } from '../src/sheet.ts';

/** Line, column, and the text above the marker, read from what a person sees. */
function read(shown: string) {
  const [head, line, marker] = shown.split('\n') as [string, string, string];
  const [, row, column] = /^Line (\d+), column (\d+): /.exec(head)!;
  return { line: Number(row), column: Number(column), marked: line.slice(marker.indexOf('^'), marker.lastIndexOf('^') + 1), text: line, marker };
}

function inFormula(source: string) {
  try {
    check(parse(source));
  } catch (error) {
    assert.ok(error instanceof FormulaError);
    return read(explain(source, error));
  }
  throw new Error('There is no mistake');
}

function inCell(input: string) {
  const sheet = new Sheet();
  sheet.set('A1', input);
  return read(sheet.mistake('A1')!);
}

const place = ({ line, column, marked }: ReturnType<typeof read>) => [line, column, marked];

test('after a comment', () => {
  assert.deepEqual(place(inFormula('1 + /* tax */ * 2')), [1, 15, '*']);
  assert.deepEqual(place(inFormula('/**/ /* a */ SUMM(1)')), [1, 14, 'SUMM']);
  assert.deepEqual(place(inFormula('1 /* one */ + 2 /* two */ 3')), [1, 27, '3']);
});

test('after a comment with line breaks', () => {
  assert.deepEqual(place(inFormula('1 + /* first\nsecond */ SUMM(2)')), [2, 11, 'SUMM']);
  assert.deepEqual(place(inFormula('/* a\n\nb */\n1 +\n* 2')), [5, 1, '*']);
});

test('in a cell, on the first line and below it', () => {
  assert.deepEqual(place(inCell('=1 + SUMM(2)')), [1, 6, 'SUMM']);
  assert.deepEqual(place(inCell('=1 +\nSUMM(2)')), [2, 1, 'SUMM']);
  assert.deepEqual(place(inCell('=1 +\n  2 +\n   SUMM(2)')), [3, 4, 'SUMM']);
  assert.equal(inCell('=1 +\nSUMM(2)').text, 'SUMM(2)');
});

test('with tabs, the marker line has the same tabs', () => {
  const first = inFormula('1 +\n\t\t2 +\t* 3');
  assert.deepEqual(place(first), [2, 7, '*']);
  assert.equal(first.marker, '\t\t   \t^');
  assert.equal(inFormula('"é"\t* * 2').marker, '   \t  ^');
  assert.equal(inCell('=\tSUMM(2)').marker, ' \t^^^^');
  assert.equal(inCell('=1 +\n\tSUMM(2)').marker, '\t^^^^');
});

test('all of it together', () => {
  const found = inCell('=SUM(A1, /* the\n\trest */ B1,\n\t/* none */\tSUMM(2))');
  assert.deepEqual(place(found), [3, 13, 'SUMM']);
  assert.equal(found.marker, '\t          \t^^^^');
});

test('a mistake at the very end', () => {
  assert.deepEqual(place(inFormula('1 + /* two */')).slice(0, 2), [1, 14]);
  assert.deepEqual(place(inCell('=1 +\n\t2 +')).slice(0, 2), [2, 5]);
});

test('the colours fit the text after a comment', () => {
  const pieces = highlight('SUM(A1 /* one */, "x") /* two */ + 12').filter(({ text }) => text.trim() !== '');
  const colourOf = (text: string) => pieces.find((piece) => piece.text === text)?.colour;
  assert.deepEqual(['SUM', 'A1', '"x"', '+', '12'].map(colourOf), ['function', 'cell', 'text', 'operator', 'number']);
  assert.equal(highlight('1 /* a */ + 2').map(({ text }) => text).join(''), '1 /* a */ + 2');
});

test('short formulas stay as they are', () => {
  assert.equal(run(['--eval', '1 + * 2'], () => '').text, 'Line 1, column 5: Expected a value, not "*"\n1 + * 2\n    ^');
  assert.equal(run(['--eval', '1 /* one */ + 2'], () => '').text, '3');
  assert.throws(() => parse('1 /* open'), FormulaError);
});
