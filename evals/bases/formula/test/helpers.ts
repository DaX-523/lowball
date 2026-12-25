import { readRef } from '../src/ast.ts';
import { check } from '../src/check.ts';
import { evaluate, type Cells } from '../src/evaluate.ts';
import { parse } from '../src/parser.ts';
import { show, type Scalar } from '../src/values.ts';

/** Cells from a list of names and values. All others are empty. */
export function cellsOf(values: Record<string, Scalar>): Cells {
  const byPlace = new Map(Object.entries(values).map(([name, value]) => {
    const { column, row } = readRef(name)!;
    return [`${column}:${row}`, value];
  }));
  const at = (column: number, row: number): Scalar => byPlace.get(`${column}:${row}`) ?? null;
  return {
    cell: ({ column, row }) => at(column, row),
    range: (from, to) => Array.from({ length: to.row - from.row + 1 }, (_, row) =>
      Array.from({ length: to.column - from.column + 1 }, (_, column) => at(from.column + column, from.row + row))),
  };
}

/** Works out a formula and shows the result as the sheet would. */
export function result(formula: string, values: Record<string, Scalar> = {}): string {
  const tree = parse(formula);
  check(tree);
  return show(evaluate(tree, cellsOf(values)));
}
