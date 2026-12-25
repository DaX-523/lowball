import type { Scalar, Value } from '../values.ts';

/** What a function wants to get. `grid` also takes one cell, `any` takes everything but a range. */
export type Kind = 'number' | 'text' | 'boolean' | 'any' | 'grid';

export type Parameter = { name: string; kind: Kind; optional?: true; /** Can come again and again. Only the last one. */ many?: true };

export type FunctionInfo = {
  name: string;
  group: 'Numbers' | 'Text' | 'Logic' | 'Dates' | 'Lists';
  about: string;
  example: string;
  parameters: Parameter[];
  returns: 'number' | 'text' | 'boolean' | 'any';
  /** Gets values that already have the right type. An error among them never gets here. */
  run: (...args: never[]) => Value;
  /** Gets its arguments unread, and reads only what it needs. For IF and the like. */
  lazy?: (args: Array<() => Scalar>) => Scalar;
  /** The result can change although no cell has. */
  volatile?: true;
};

export const define = (info: FunctionInfo): FunctionInfo => info;
