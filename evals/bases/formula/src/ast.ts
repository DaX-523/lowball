import type { BinaryOperator } from './operators.ts';

/** Where a part of the formula is in its text. */
export type Span = { start: number; end: number };
/** Rows and columns count from 1. `fixed` is the $ in $A$1. */
export type CellRef = { column: number; row: number; fixedColumn: boolean; fixedRow: boolean };

export type Node = Span & (
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'boolean'; value: boolean }
  /** Only the simplifier makes these: a part that is always this error. */
  | { kind: 'error'; code: string }
  | { kind: 'cell'; ref: CellRef }
  | { kind: 'range'; from: CellRef; to: CellRef }
  | { kind: 'negate'; operand: Node }
  | { kind: 'percent'; operand: Node }
  | { kind: 'binary'; operator: BinaryOperator; left: Node; right: Node; operatorAt: number }
  | { kind: 'call'; name: string; args: Node[] }
);
export type NodeOf<Kind extends Node['kind']> = Extract<Node, { kind: Kind }>;

export function childrenOf(node: Node): Node[] {
  switch (node.kind) {
    case 'negate':
    case 'percent': return [node.operand];
    case 'binary': return [node.left, node.right];
    case 'call': return node.args;
    default: return [];
  }
}

/** The node itself and everything below it. */
export function* walk(node: Node): Generator<Node> {
  yield node;
  for (const child of childrenOf(node)) yield* walk(child);
}

/** 1 is A, 26 is Z and 27 is AA. */
export function columnName(column: number): string {
  let name = '';
  for (let left = column; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

export const columnNumber = (name: string): number => [...name.toUpperCase()].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);

export const showRef = ({ column, row, fixedColumn, fixedRow }: CellRef): string =>
  `${fixedColumn ? '$' : ''}${columnName(column)}${fixedRow ? '$' : ''}${row}`;

export const MAX_COLUMN = 702; // ZZ
export const MAX_ROW = 10_000;

/** Reads `B7` or `$B$7`. null: it is not a cell, or it is outside the sheet. */
export function readRef(text: string): CellRef | null {
  const match = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,5})$/.exec(text);
  if (!match) return null;
  const ref = { column: columnNumber(match[2]!), row: Number(match[4]), fixedColumn: match[1] === '$', fixedRow: match[3] === '$' };
  return ref.column <= MAX_COLUMN && ref.row <= MAX_ROW ? ref : null;
}
