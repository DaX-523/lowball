import { error, type Scalar } from '../values.ts';
import { define } from './types.ts';

/** A date is the number of days since 1 January 1970. So it can be sorted, compared and counted. */
const DAY = 86_400_000;
const number = (name: string) => ({ name, kind: 'number' as const });
const parts = (day: number) => new Date(Math.floor(day) * DAY);

export function dayNumber(year: number, month: number, day: number): Scalar {
  if (year < 1900 || year > 9999) return error('#NUM!');
  return Math.round(Date.UTC(Math.trunc(year), Math.trunc(month) - 1, Math.trunc(day)) / DAY);
}

export const DATES = [
  define({ name: 'DATE', group: 'Dates', about: 'A day as a number. Month 13 is January of the next year.', example: 'DATE(2027, 1, 31)', parameters: [number('year'), number('month'), number('day')], returns: 'number', run: dayNumber }),
  define({
    name: 'DATEVALUE', group: 'Dates', about: 'Reads a day that is written as 2027-01-31.', example: 'DATEVALUE("2027-01-31")', parameters: [{ name: 'text', kind: 'text' }], returns: 'number',
    run: (text: string) => {
      const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text.trim());
      if (!match) return error('#VALUE!');
      const day = dayNumber(Number(match[1]), Number(match[2]), Number(match[3]));
      return typeof day === 'number' && parts(day).toISOString().startsWith(text.trim()) ? day : error('#VALUE!');
    },
  }),
  define({ name: 'YEAR', group: 'Dates', about: 'The year of a day.', example: 'YEAR(A1)', parameters: [number('day')], returns: 'number', run: (day: number) => parts(day).getUTCFullYear() }),
  define({ name: 'MONTH', group: 'Dates', about: 'The month of a day, from 1 to 12.', example: 'MONTH(A1)', parameters: [number('day')], returns: 'number', run: (day: number) => parts(day).getUTCMonth() + 1 }),
  define({ name: 'DAY', group: 'Dates', about: 'The day in its month.', example: 'DAY(A1)', parameters: [number('day')], returns: 'number', run: (day: number) => parts(day).getUTCDate() }),
  define({ name: 'WEEKDAY', group: 'Dates', about: 'The day in its week. Monday is 1 and Sunday is 7.', example: 'WEEKDAY(A1)', parameters: [number('day')], returns: 'number', run: (day: number) => parts(day).getUTCDay() || 7 }),
  define({ name: 'SHOWDATE', group: 'Dates', about: 'Writes a day as 2027-01-31.', example: 'SHOWDATE(A1)', parameters: [number('day')], returns: 'text', run: (day: number) => (Math.abs(day) > 2_900_000 ? error('#NUM!') : parts(day).toISOString().slice(0, 10)) }),
  define({ name: 'TODAY', group: 'Dates', about: 'The day it is now.', example: 'TODAY()', parameters: [], returns: 'number', volatile: true, run: () => Math.floor(Date.now() / DAY) }),
];
