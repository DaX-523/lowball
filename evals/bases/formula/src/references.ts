import { walk, type CellRef, type Node } from './ast.ts';

/** The name of a cell inside this program, without `$`. */
export const keyOf = ({ column, row }: Pick<CellRef, 'column' | 'row'>): string => `${column}:${row}`;

export function* cellsIn(from: CellRef, to: CellRef): Generator<CellRef> {
  for (let row = from.row; row <= to.row; row++) {
    for (let column = from.column; column <= to.column; column++) yield { column, row, fixedColumn: false, fixedRow: false };
  }
}

/** Every cell that a formula reads. */
export function referencesOf(node: Node): Set<string> {
  const keys = new Set<string>();
  for (const part of walk(node)) {
    if (part.kind === 'cell') keys.add(keyOf(part.ref));
    if (part.kind === 'range') for (const ref of cellsIn(part.from, part.to)) keys.add(keyOf(ref));
  }
  return keys;
}

/** The same formula for a cell further down or to the right. A `$` keeps a row or a column where it is. */
export function shift(node: Node, columns: number, rows: number): Node {
  const move = (ref: CellRef): CellRef => ({
    ...ref,
    column: ref.fixedColumn ? ref.column : ref.column + columns,
    row: ref.fixedRow ? ref.row : ref.row + rows,
  });
  const outside = ({ column, row }: CellRef) => column < 1 || row < 1;
  switch (node.kind) {
    case 'cell': {
      const ref = move(node.ref);
      return outside(ref) ? { kind: 'error', code: '#REF!', start: node.start, end: node.end } : { ...node, ref };
    }
    case 'range': {
      const [from, to] = [move(node.from), move(node.to)];
      return outside(from) || outside(to) ? { kind: 'error', code: '#REF!', start: node.start, end: node.end } : { ...node, from, to };
    }
    case 'negate':
    case 'percent': return { ...node, operand: shift(node.operand, columns, rows) };
    case 'binary': return { ...node, left: shift(node.left, columns, rows), right: shift(node.right, columns, rows) };
    case 'call': return { ...node, args: node.args.map((arg) => shift(arg, columns, rows)) };
    default: return node;
  }
}
