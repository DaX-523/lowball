import { DATES } from './dates.ts';
import { LISTS } from './lists.ts';
import { LOGIC } from './logic.ts';
import { NUMBERS } from './numbers.ts';
import { TEXT } from './text.ts';
import type { FunctionInfo } from './types.ts';

export const FUNCTIONS: readonly FunctionInfo[] = [...NUMBERS, ...TEXT, ...LOGIC, ...DATES, ...LISTS];

const BY_NAME = new Map(FUNCTIONS.map((info) => [info.name, info]));

export const functionInfo = (name: string): FunctionInfo | undefined => BY_NAME.get(name);

/** `ROUND(value, [digits])`, as the reference shows it. */
export const signature = ({ name, parameters }: FunctionInfo): string =>
  `${name}(${parameters.map((parameter) => (parameter.optional ? `[${parameter.name}]` : parameter.many ? `${parameter.name}, ...` : parameter.name)).join(', ')})`;

/** The name that somebody most likely meant, or null. */
export function closest(name: string): string | null {
  const best = FUNCTIONS.map((info) => ({ name: info.name, off: distance(name, info.name) })).sort((a, b) => a.off - b.off)[0]!;
  return best.off <= 2 ? best.name : null;
}

/** How many letters have to change, go or be added. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (const [i, letter] of [...a].entries()) {
    const next = [i + 1];
    for (const [j, other] of [...b].entries()) next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + (letter === other ? 0 : 1)));
    row = next;
  }
  return row.at(-1)!;
}
