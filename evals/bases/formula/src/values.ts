export const ERROR_CODES = ['#DIV/0!', '#VALUE!', '#NAME?', '#REF!', '#NUM!', '#N/A', '#CYCLE!'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** An error that is the value of a cell. It is not thrown. */
export type ErrorValue = { error: ErrorCode };
export type Scalar = number | string | boolean | null | ErrorValue;
/** Rows of cells, all with the same length. */
export type Grid = Scalar[][];
export type Value = Scalar | Grid;

export const error = (code: ErrorCode): ErrorValue => ({ error: code });
export const isError = (value: Value): value is ErrorValue => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isGrid = (value: Value): value is Grid => Array.isArray(value);

/** Text that looks like a number counts as one, as in other spreadsheets. An empty cell is 0. */
export function toNumber(value: Scalar): number | ErrorValue {
  if (isError(value)) return value;
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const text = value.trim();
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : error('#VALUE!');
}

export function toText(value: Scalar): string | ErrorValue {
  if (isError(value)) return value;
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return typeof value === 'number' ? showNumber(value) : value;
}

export function toBoolean(value: Scalar): boolean | ErrorValue {
  if (isError(value)) return value;
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = value.trim().toUpperCase();
  return text === 'TRUE' ? true : text === 'FALSE' ? false : error('#VALUE!');
}

/** At most 12 digits that matter, so 0.1 + 0.2 shows as 0.3. */
export const showNumber = (value: number): string => String(Number(value.toPrecision(12)));

/** A result that is not a normal number is an error in the sheet. */
export const checked = (value: number): number | ErrorValue => (Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : error('#NUM!'));

const RANK = { number: 0, string: 1, boolean: 2 } as const;

/** Numbers come before text, and text before TRUE and FALSE. Capital letters do not matter. */
export function compare(a: Scalar, b: Scalar): number | ErrorValue {
  if (isError(a)) return a;
  if (isError(b)) return b;
  const left = a ?? emptyLike(b);
  const right = b ?? emptyLike(a);
  if (typeof left !== typeof right) return RANK[typeof left as keyof typeof RANK] - RANK[typeof right as keyof typeof RANK];
  if (typeof left === 'string') {
    const [x, y] = [left.toLowerCase(), (right as string).toLowerCase()];
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(left) - Number(right);
}

/** An empty cell equals 0, an empty text and FALSE. */
const emptyLike = (other: Scalar): number | string | boolean => (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0);

/** How a value looks in the sheet. */
export function show(value: Value): string {
  if (isGrid(value)) return value.map((row) => row.map(show).join('\t')).join('\n');
  if (isError(value)) return value.error;
  return toText(value) as string;
}
