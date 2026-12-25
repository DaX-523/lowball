import { compare, error, isError, toText, type Grid, type Scalar } from '../values.ts';
import { numbersIn } from './numbers.ts';
import { define, type Parameter } from './types.ts';

const grid = (name: string): Parameter => ({ name, kind: 'grid' });
const number = (name: string): Parameter => ({ name, kind: 'number' });
const test: Parameter = { name: 'test', kind: 'any' };

const same = (a: Scalar, b: Scalar) => compare(a, b) === 0;

/** `">10"`, `"<>yes"` or just a value to look for. */
export function matcher(test: Scalar): (cell: Scalar) => boolean {
  const match = typeof test === 'string' ? /^(<=|>=|<>|<|>|=)(.*)$/s.exec(test) : null;
  if (!match) return (cell) => cell !== null && same(cell, test);
  const [, sign, rest = ''] = match;
  const wanted: Scalar = rest.trim() !== '' && !Number.isNaN(Number(rest)) ? Number(rest) : rest;
  return (cell) => {
    if (sign === '=') return cell !== null && same(cell, wanted);
    if (sign === '<>') return !same(cell, wanted);
    // A text is never larger than a number here, and an empty cell is not smaller.
    if (typeof cell !== typeof wanted) return false;
    const order = compare(cell, wanted) as number;
    return sign === '<' ? order < 0 : sign === '<=' ? order <= 0 : sign === '>' ? order > 0 : order >= 0;
  };
}

/** The numbers of the second range where the first one fits. Both must have the same shape. */
function matching(cells: Grid, wanted: Scalar, values: Grid): number[] | { error: string } {
  if (cells.length !== values.length || cells[0]?.length !== values[0]?.length) return error('#VALUE!');
  const fits = matcher(wanted);
  return numbersIn([[values.flat().filter((_value, index) => fits(cells.flat()[index]!))]]);
}

export const LISTS = [
  define({ name: 'COUNT', group: 'Lists', about: 'How many cells hold a number.', example: 'COUNT(A1:A9)', parameters: [{ name: 'cells', kind: 'grid', many: true }], returns: 'number', run: (...grids: Grid[]) => grids.flat(2).filter((cell) => typeof cell === 'number').length }),
  define({ name: 'COUNTA', group: 'Lists', about: 'How many cells are not empty.', example: 'COUNTA(A1:A9)', parameters: [{ name: 'cells', kind: 'grid', many: true }], returns: 'number', run: (...grids: Grid[]) => grids.flat(2).filter((cell) => cell !== null).length }),
  define({ name: 'COUNTIF', group: 'Lists', about: 'How many cells fit a test, such as ">10" or "yes".', example: 'COUNTIF(A1:A9, ">10")', parameters: [grid('cells'), test], returns: 'number', run: (cells: Grid, wanted: Scalar) => cells.flat().filter(matcher(wanted)).length }),
  define({
    name: 'SUMIF', group: 'Lists', about: 'Adds the numbers next to the cells that fit a test.', example: 'SUMIF(A1:A9, "yes", B1:B9)',
    parameters: [grid('cells'), test, { ...grid('values'), optional: true }], returns: 'number',
    run: (cells: Grid, wanted: Scalar, values: Grid = cells) => {
      const numbers = matching(cells, wanted, values);
      return Array.isArray(numbers) ? numbers.reduce((total, value) => total + value, 0) : (numbers as Scalar);
    },
  }),
  define({
    name: 'LOOKUP', group: 'Lists', about: 'Finds a value in the first column and gives the cell in another column of that row. #N/A if it is not there.', example: 'LOOKUP("tea", A1:C9, 3)',
    parameters: [{ name: 'value', kind: 'any' }, grid('table'), number('column')], returns: 'any',
    run: (wanted: Scalar, table: Grid, column: number) => {
      if (column < 1 || column > (table[0]?.length ?? 0)) return error('#REF!');
      const row = table.find(([first]) => first !== null && same(first!, wanted));
      return row ? row[Math.trunc(column) - 1]! : error('#N/A');
    },
  }),
  define({
    name: 'INDEX', group: 'Lists', about: 'One cell of a range, by row and column from 1.', example: 'INDEX(A1:C9, 2, 3)', parameters: [grid('cells'), number('row'), { ...number('column'), optional: true }], returns: 'any',
    run: (cells: Grid, row: number, column = 1) => cells[Math.trunc(row) - 1]?.[Math.trunc(column) - 1] ?? (cells[Math.trunc(row) - 1] && cells[0]![Math.trunc(column) - 1] !== undefined ? null : error('#REF!')),
  }),
  define({
    name: 'UNIQUE', group: 'Lists', about: 'How many different values there are. Empty cells do not count.', example: 'UNIQUE(A1:A9)', parameters: [grid('cells')], returns: 'number',
    run: (cells: Grid) => {
      const values = cells.flat().filter((cell) => cell !== null);
      return values.find(isError) ?? new Set(values.map((cell) => `${typeof cell}:${(toText(cell) as string).toLowerCase()}`)).size;
    },
  }),
];
