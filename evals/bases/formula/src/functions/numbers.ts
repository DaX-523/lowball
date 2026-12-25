import { error, isError, toNumber, type Grid, type Scalar } from '../values.ts';
import { define } from './types.ts';

const number = (name: string) => ({ name, kind: 'number' as const });
const grids = { name: 'cells', kind: 'grid' as const, many: true as const };

/** The numbers in some ranges. Text and empty cells do not count, and the first error wins. */
export function numbersIn(grids: Grid[]): number[] | { error: string } {
  const found: number[] = [];
  for (const cell of grids.flat(2)) {
    if (isError(cell)) return cell;
    if (typeof cell === 'number') found.push(cell);
  }
  return found;
}

const overNumbers = (work: (numbers: number[]) => Scalar) => (...grids: Grid[]): Scalar => {
  const numbers = numbersIn(grids);
  return Array.isArray(numbers) ? work(numbers) : (numbers as Scalar);
};
const sum = (numbers: number[]) => numbers.reduce((total, value) => total + value, 0);

/** Half goes away from zero. The small shift hides that 1.005 is a little less than it looks. */
export function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  const scaled = Math.abs(value) * scale;
  return (Math.sign(value) * Math.round(scaled + scaled * Number.EPSILON)) / scale;
}

export const NUMBERS = [
  define({ name: 'SUM', group: 'Numbers', about: 'Adds all numbers.', example: 'SUM(A1:A9, C1)', parameters: [grids], returns: 'number', run: overNumbers(sum) }),
  define({ name: 'AVERAGE', group: 'Numbers', about: 'The mean of all numbers. Without any, it is #DIV/0!.', example: 'AVERAGE(A1:A9)', parameters: [grids], returns: 'number', run: overNumbers((all) => (all.length === 0 ? error('#DIV/0!') : sum(all) / all.length)) }),
  define({ name: 'MIN', group: 'Numbers', about: 'The smallest number, or 0 without any.', example: 'MIN(A1:A9)', parameters: [grids], returns: 'number', run: overNumbers((all) => all.reduce((a, b) => Math.min(a, b), all[0] ?? 0)) }),
  define({ name: 'MAX', group: 'Numbers', about: 'The largest number, or 0 without any.', example: 'MAX(A1:A9)', parameters: [grids], returns: 'number', run: overNumbers((all) => all.reduce((a, b) => Math.max(a, b), all[0] ?? 0)) }),
  define({
    name: 'MEDIAN', group: 'Numbers', about: 'The number in the middle.', example: 'MEDIAN(A1:A9)', parameters: [grids], returns: 'number',
    run: overNumbers((all) => {
      if (all.length === 0) return error('#NUM!');
      const sorted = all.toSorted((a, b) => a - b);
      const half = sorted.length >> 1;
      return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
    }),
  }),
  define({ name: 'ROUND', group: 'Numbers', about: 'Rounds to some digits after the point. Half goes away from zero.', example: 'ROUND(A1, 2)', parameters: [number('value'), { ...number('digits'), optional: true }], returns: 'number', run: (value: number, digits = 0) => round(value, Math.trunc(digits)) }),
  define({ name: 'FLOOR', group: 'Numbers', about: 'The whole number below.', example: 'FLOOR(A1)', parameters: [number('value')], returns: 'number', run: (value: number) => Math.floor(value) }),
  define({ name: 'CEILING', group: 'Numbers', about: 'The whole number above.', example: 'CEILING(A1)', parameters: [number('value')], returns: 'number', run: (value: number) => Math.ceil(value) }),
  define({ name: 'ABS', group: 'Numbers', about: 'The number without its minus.', example: 'ABS(A1)', parameters: [number('value')], returns: 'number', run: (value: number) => Math.abs(value) }),
  define({ name: 'MOD', group: 'Numbers', about: 'What is left after a division. It has the sign of the second number.', example: 'MOD(A1, 7)', parameters: [number('value'), number('by')], returns: 'number', run: (value: number, by: number) => (by === 0 ? error('#DIV/0!') : value - by * Math.floor(value / by)) }),
  define({ name: 'SQRT', group: 'Numbers', about: 'The square root. Below zero it is #NUM!.', example: 'SQRT(A1)', parameters: [number('value')], returns: 'number', run: (value: number) => (value < 0 ? error('#NUM!') : Math.sqrt(value)) }),
  define({ name: 'POWER', group: 'Numbers', about: 'The same as ^.', example: 'POWER(A1, 2)', parameters: [number('value'), number('exponent')], returns: 'number', run: (value: number, exponent: number) => value ** exponent }),
  define({ name: 'PI', group: 'Numbers', about: 'The number pi.', example: 'PI()', parameters: [], returns: 'number', run: () => Math.PI }),
  define({
    name: 'VALUE', group: 'Numbers', about: 'Turns a text into a number.', example: 'VALUE("12.5")', parameters: [{ name: 'text', kind: 'text' }], returns: 'number',
    run: (text: string) => (text.trim() === '' ? error('#VALUE!') : toNumber(text)),
  }),
];
