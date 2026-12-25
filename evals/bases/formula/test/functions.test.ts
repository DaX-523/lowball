import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FUNCTIONS } from '../src/functions/index.ts';
import { round } from '../src/functions/numbers.ts';
import { error, type Scalar } from '../src/values.ts';
import { result } from './helpers.ts';

const SHOP: Record<string, Scalar> = {
  A1: 'tea', B1: 4, C1: 'yes', A2: 'mug', B2: 12.5, C2: 'no', A3: 'pot', B3: 40, C3: 'yes', A4: 'tea', B4: 6, C4: null,
};

const CASES: Array<[string, string]> = [
  ['SUM(B1:B4)', '62.5'], ['SUM(B1:B2, 1, "x")', '17.5'], ['SUM(A1:A4)', '0'],
  ['AVERAGE(B1:B4)', '15.625'], ['AVERAGE(A1:A4)', '#DIV/0!'],
  ['MIN(B1:B4)', '4'], ['MAX(B1:B4)', '40'], ['MAX(A1:A4)', '0'], ['MIN(-5, -2)', '-5'],
  ['MEDIAN(B1:B4)', '9.25'], ['MEDIAN(1, 5, 3)', '3'], ['MEDIAN(A1:A4)', '#NUM!'],
  ['ROUND(2.5)', '3'], ['ROUND(-2.5)', '-3'], ['ROUND(1.005, 2)', '1.01'], ['ROUND(1234, -2)', '1200'],
  ['FLOOR(-1.5)', '-2'], ['CEILING(-1.5)', '-1'], ['ABS(-3)', '3'],
  ['MOD(10, 3)', '1'], ['MOD(-1, 7)', '6'], ['MOD(1, 0)', '#DIV/0!'],
  ['SQRT(9)', '3'], ['SQRT(-1)', '#NUM!'], ['POWER(2, 10)', '1024'], ['ROUND(PI(), 3)', '3.142'],
  ['VALUE(" 12.5 ")', '12.5'], ['VALUE("")', '#VALUE!'], ['VALUE("ten")', '#VALUE!'],
  ['UPPER("tea")', 'TEA'], ['LOWER("TEA")', 'tea'], ['TRIM("  a   b ")', 'a b'],
  ['LEN("día")', '3'], ['LEN(125)', '3'], ['LEFT("spreadsheet", 6)', 'spread'], ['LEFT("abc")', 'a'], ['LEFT("abc", 0)', ''],
  ['RIGHT("spreadsheet", 5)', 'sheet'], ['RIGHT("abc", 0)', ''], ['MID("spreadsheet", 7, 5)', 'sheet'], ['MID("abc", 0, 1)', '#VALUE!'],
  ['FIND("m", "a@mail")', '3'], ['FIND("z", "abc")', '#VALUE!'],
  ['SUBSTITUTE("1.2.3", ".", "-")', '1-2-3'], ['SUBSTITUTE("abc", "", "x")', 'abc'], ['SUBSTITUTE("a", "a", "$&")', '$&'],
  ['REPT("ab", 3)', 'ababab'], ['REPT("a", -1)', '#VALUE!'], ['JOIN(", ", A1:A3)', 'tea, mug, pot'], ['JOIN("-", C3:C4, "x")', 'yes-x'],
  ['IF(B1 > 3, "many", "few")', 'many'], ['IF("maybe", 1, 2)', '#VALUE!'], ['IFERROR(1 / 0, 0)', '0'], ['IFERROR(A1, 0)', 'tea'], ['ISERROR(1 / 0)', 'TRUE'], ['ISERROR(1)', 'FALSE'],
  ['ISBLANK(C4)', 'TRUE'], ['ISBLANK("")', 'FALSE'],
  ['AND(B1 > 1, B2 > 1)', 'TRUE'], ['AND(TRUE, 0)', 'FALSE'], ['OR(FALSE, 1)', 'TRUE'], ['OR(C4)', 'FALSE'], ['AND(A1)', '#VALUE!'], ['NOT(0)', 'TRUE'],
  ['SHOWDATE(DATE(2027, 1, 31))', '2027-01-31'], ['SHOWDATE(DATE(2027, 13, 1))', '2028-01-01'], ['DATE(100, 1, 1)', '#NUM!'],
  ['DATEVALUE("2027-03-01") - DATEVALUE("2027-02-01")', '28'], ['DATEVALUE("2027-02-30")', '#VALUE!'], ['DATEVALUE("soon")', '#VALUE!'],
  ['YEAR(DATE(2028, 2, 29))', '2028'], ['MONTH(DATE(2028, 2, 29))', '2'], ['DAY(DATE(2028, 2, 29))', '29'],
  ['WEEKDAY(DATE(2027, 1, 4))', '1'], ['WEEKDAY(DATE(2027, 1, 3))', '7'],
  ['COUNT(A1:C4)', '4'], ['COUNTA(A1:C4)', '11'],
  ['COUNTIF(A1:A4, "TEA")', '2'], ['COUNTIF(B1:B4, ">5")', '3'], ['COUNTIF(B1:B4, 40)', '1'], ['COUNTIF(C1:C4, "<>yes")', '2'], ['COUNTIF(B1:B4, "<=6")', '2'],
  ['SUMIF(A1:A4, "tea", B1:B4)', '10'], ['SUMIF(B1:B4, ">=12.5")', '52.5'], ['SUMIF(A1:A4, "tea", B1:B3)', '#VALUE!'],
  ['LOOKUP("Mug", A1:C4, 2)', '12.5'], ['LOOKUP("cup", A1:C4, 2)', '#N/A'], ['LOOKUP("mug", A1:C4, 4)', '#REF!'],
  ['INDEX(A1:C4, 3, 2)', '40'], ['INDEX(A1:C4, 4, 3)', ''], ['INDEX(A1:C4, 5)', '#REF!'], ['INDEX(A1:A4, 2)', 'mug'],
  ['UNIQUE(A1:A4)', '3'], ['UNIQUE(C1:C4)', '2'],
];

for (const { name } of FUNCTIONS.filter((info) => !info.volatile)) {
  test(name, () => {
    const cases = CASES.filter(([formula]) => new RegExp(`\\b${name}\\(`).test(formula));
    assert.ok(cases.length > 0, `${name} has no example here`);
    for (const [formula, expected] of cases) assert.equal(result(formula, SHOP), expected, formula);
  });
}

test('an error in a range goes on, except where a function counts', () => {
  const values = { A1: 1, A2: error('#N/A'), A3: 3 };
  for (const name of ['SUM', 'AVERAGE', 'MAX', 'MEDIAN', 'UNIQUE']) assert.equal(result(`${name}(A1:A3)`, values), '#N/A', name);
  assert.equal(result('COUNT(A1:A3)', values), '2');
  assert.equal(result('COUNTA(A1:A3)', values), '3');
  assert.equal(result('SUMIF(A1:A3, ">0")', values), '4');
});

test('TODAY is a whole number of days', () => {
  const today = Number(result('TODAY()'));
  assert.ok(Number.isInteger(today) && today > 20_000);
});

test('rounds amounts of money the way people do', () => {
  for (const [value, expected] of [[1.005, 1.01], [2.675, 2.68], [1.115, 1.12], [-1.005, -1.01], [1.004, 1]] as const) assert.equal(round(value, 2), expected);
});
