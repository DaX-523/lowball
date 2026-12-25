export type OperatorInfo = {
  symbol: string;
  /** A higher number binds tighter. */
  binds: number;
  /** `2 ^ 3 ^ 2` is `2 ^ (3 ^ 2)`. All others go from left to right. */
  rightFirst?: true;
  about: string;
  example: string;
};

/** Every operator between two values. The parser, the formatter and the reference use this table. */
export const OPERATORS = [
  { symbol: '??', binds: 0.5, about: 'The left side, or the right side if the left side is empty or an error.', example: 'A1 ?? 0' },
  { symbol: '=', binds: 1, about: 'Both sides are the same. Capital letters do not matter.', example: 'A1 = "yes"' },
  { symbol: '<>', binds: 1, about: 'The sides are different.', example: 'A1 <> 0' },
  { symbol: '<', binds: 1, about: 'The left side is smaller.', example: 'A1 < 10' },
  { symbol: '<=', binds: 1, about: 'The left side is smaller, or both are the same.', example: 'A1 <= 10' },
  { symbol: '>', binds: 1, about: 'The left side is larger.', example: 'A1 > 10' },
  { symbol: '>=', binds: 1, about: 'The left side is larger, or both are the same.', example: 'A1 >= 10' },
  { symbol: '&', binds: 2, about: 'Puts two texts together.', example: 'A1 & " euros"' },
  { symbol: '+', binds: 3, about: 'Adds.', example: 'A1 + 1' },
  { symbol: '-', binds: 3, about: 'Takes away.', example: 'A1 - 1' },
  { symbol: '*', binds: 4, about: 'Multiplies.', example: 'A1 * 1.2' },
  { symbol: '/', binds: 4, about: 'Divides. By 0 gives #DIV/0!.', example: 'A1 / 2' },
  { symbol: '^', binds: 5, rightFirst: true, about: 'To the power of.', example: 'A1 ^ 2' },
] as const satisfies OperatorInfo[];

export type BinaryOperator = (typeof OPERATORS)[number]['symbol'];

const BY_SYMBOL = new Map<string, OperatorInfo>(OPERATORS.map((info) => [info.symbol, info]));

export const operatorInfo = (symbol: string): OperatorInfo | undefined => BY_SYMBOL.get(symbol);

/** The minus in front of a value binds tighter than `*`, but not as tight as `^`: -2 ^ 2 is -4. */
export const NEGATE_BINDS = 4.5;
/** `50%` binds tightest of all. */
export const PERCENT_BINDS = 6;
