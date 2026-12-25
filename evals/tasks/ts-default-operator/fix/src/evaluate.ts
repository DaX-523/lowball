import type { CellRef, Node } from './ast.ts';
import { parameterAt } from './check.ts';
import { functionInfo } from './functions/index.ts';
import type { FunctionInfo, Kind } from './functions/types.ts';
import type { BinaryOperator } from './operators.ts';
import { checked, compare, error, isError, isGrid, toBoolean, toNumber, toText, type ErrorCode, type Grid, type Scalar, type Value } from './values.ts';

/** Where the values of other cells come from. */
export type Cells = { cell: (ref: CellRef) => Scalar; range: (from: CellRef, to: CellRef) => Grid };

export const NO_CELLS: Cells = { cell: () => null, range: () => [[null]] };

/** Works out a formula. It has to be checked first. */
export function evaluate(node: Node, cells: Cells = NO_CELLS): Value {
  switch (node.kind) {
    case 'number':
    case 'text':
    case 'boolean': return node.value;
    case 'error': return error(node.code as ErrorCode);
    case 'cell': return cells.cell(node.ref);
    case 'range': return cells.range(node.from, node.to);
    case 'negate': return onNumber(scalar(node.operand, cells), (value) => -value);
    case 'percent': return onNumber(scalar(node.operand, cells), (value) => value / 100);
    case 'binary': {
      const left = scalar(node.left, cells);
      if (node.operator === '??') return left === null || isError(left) ? scalar(node.right, cells) : left;
      return binary(node.operator, left, scalar(node.right, cells));
    }
    case 'call': return call(functionInfo(node.name)!, node.args, cells);
  }
}

function scalar(node: Node, cells: Cells): Scalar {
  const value = evaluate(node, cells);
  return isGrid(value) ? error('#VALUE!') : value;
}

function onNumber(value: Scalar, work: (value: number) => number): Scalar {
  const number = toNumber(value);
  return isError(number) ? number : checked(work(number));
}

/** If both sides are errors, the left one goes on. */
export function binary(operator: Exclude<BinaryOperator, '??'>, left: Scalar, right: Scalar): Scalar {
  if (isError(left)) return left;
  if (isError(right)) return right;
  switch (operator) {
    case '&': return `${toText(left)}${toText(right)}`;
    case '=': return compare(left, right) === 0;
    case '<>': return compare(left, right) !== 0;
    case '<': return (compare(left, right) as number) < 0;
    case '<=': return (compare(left, right) as number) <= 0;
    case '>': return (compare(left, right) as number) > 0;
    case '>=': return (compare(left, right) as number) >= 0;
  }
  const [a, b] = [toNumber(left), toNumber(right)];
  if (isError(a)) return a;
  if (isError(b)) return b;
  switch (operator) {
    case '+': return checked(a + b);
    case '-': return checked(a - b);
    case '*': return checked(a * b);
    case '/': return b === 0 ? error('#DIV/0!') : checked(a / b);
    case '^': return checked(a ** b);
  }
}

function call(info: FunctionInfo, args: Node[], cells: Cells): Value {
  if (info.lazy) return info.lazy(args.map((arg) => () => scalar(arg, cells)));
  const values: Value[] = [];
  for (const [index, arg] of args.entries()) {
    const value = convert(evaluate(arg, cells), parameterAt(info, index).kind);
    if (isError(value)) return value;
    values.push(value);
  }
  const result = info.run(...(values as never[]));
  return typeof result === 'number' ? checked(result) : result;
}

/** An error in a single value goes on. An error inside a range is for the function to find. */
function convert(value: Value, kind: Kind): Value {
  if (kind === 'grid') return isGrid(value) ? value : isError(value) ? value : [[value]];
  if (isGrid(value)) return error('#VALUE!');
  if (kind === 'number') return toNumber(value);
  if (kind === 'text') return toText(value);
  if (kind === 'boolean') return toBoolean(value);
  return value;
}
