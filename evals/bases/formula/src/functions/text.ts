import { error, isError, toText, type Grid, type Scalar } from '../values.ts';
import { define } from './types.ts';

const text = (name: string) => ({ name, kind: 'text' as const });
const number = (name: string) => ({ name, kind: 'number' as const });
const length = (count: number) => Math.max(0, Math.trunc(count));

export const TEXT = [
  define({ name: 'UPPER', group: 'Text', about: 'All capital letters.', example: 'UPPER(A1)', parameters: [text('text')], returns: 'text', run: (value: string) => value.toUpperCase() }),
  define({ name: 'LOWER', group: 'Text', about: 'All small letters.', example: 'LOWER(A1)', parameters: [text('text')], returns: 'text', run: (value: string) => value.toLowerCase() }),
  define({ name: 'TRIM', group: 'Text', about: 'Takes away spaces at both ends, and double spaces inside.', example: 'TRIM(A1)', parameters: [text('text')], returns: 'text', run: (value: string) => value.trim().replaceAll(/ {2,}/g, ' ') }),
  define({ name: 'LEN', group: 'Text', about: 'How many characters a text has.', example: 'LEN(A1)', parameters: [text('text')], returns: 'number', run: (value: string) => [...value].length }),
  define({ name: 'LEFT', group: 'Text', about: 'The first characters.', example: 'LEFT(A1, 3)', parameters: [text('text'), { ...number('count'), optional: true }], returns: 'text', run: (value: string, count = 1) => [...value].slice(0, length(count)).join('') }),
  define({ name: 'RIGHT', group: 'Text', about: 'The last characters.', example: 'RIGHT(A1, 3)', parameters: [text('text'), { ...number('count'), optional: true }], returns: 'text', run: (value: string, count = 1) => (length(count) === 0 ? '' : [...value].slice(-length(count)).join('')) }),
  define({ name: 'MID', group: 'Text', about: 'Characters from the middle. The first one is number 1.', example: 'MID(A1, 2, 3)', parameters: [text('text'), number('start'), number('count')], returns: 'text', run: (value: string, start: number, count: number) => (start < 1 ? error('#VALUE!') : [...value].slice(Math.trunc(start) - 1, Math.trunc(start) - 1 + length(count)).join('')) }),
  define({
    name: 'FIND', group: 'Text', about: 'Where a text is in another one. #VALUE! if it is not there.', example: 'FIND("@", A1)', parameters: [text('part'), text('text')], returns: 'number',
    run: (part: string, value: string) => (value.includes(part) ? value.indexOf(part) + 1 : error('#VALUE!')),
  }),
  define({ name: 'SUBSTITUTE', group: 'Text', about: 'Puts a new text in every place of an old one.', example: 'SUBSTITUTE(A1, ".", ",")', parameters: [text('text'), text('old'), text('new')], returns: 'text', run: (value: string, old: string, next: string) => (old === '' ? value : value.replaceAll(old, () => next)) }),
  define({ name: 'REPT', group: 'Text', about: 'The same text several times.', example: 'REPT("*", A1)', parameters: [text('text'), number('times')], returns: 'text', run: (value: string, times: number) => (times < 0 || times * value.length > 10_000 ? error('#VALUE!') : value.repeat(Math.trunc(times))) }),
  define({
    name: 'JOIN', group: 'Text', about: 'Puts all cells together, with a text between them. Empty cells are left out.', example: 'JOIN(", ", A1:A9)',
    parameters: [text('between'), { name: 'cells', kind: 'grid', many: true }], returns: 'text',
    run: (between: string, ...grids: Grid[]): Scalar => {
      const texts = grids.flat(2).map(toText);
      return texts.find(isError) ?? texts.filter((part) => part !== '').join(between);
    },
  }),
];
