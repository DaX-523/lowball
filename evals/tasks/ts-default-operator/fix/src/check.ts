import type { Node } from './ast.ts';
import { FormulaError } from './errors.ts';
import { closest, functionInfo, signature } from './functions/index.ts';
import type { FunctionInfo } from './functions/types.ts';

/** What we know about a value before anything runs. `any` can be everything, because a cell can. */
export type Type = 'number' | 'text' | 'boolean' | 'any' | 'grid';

/**
 * Finds mistakes that no value of a cell can make right, such as a function that does not exist.
 * Returns what kind of value the formula gives, and throws a FormulaError at the first mistake.
 */
export function check(node: Node): Type {
  switch (node.kind) {
    case 'number':
    case 'text':
    case 'boolean': return node.kind;
    case 'error':
    case 'cell': return 'any';
    case 'range': return 'grid';
    case 'negate':
    case 'percent':
      single(node.operand);
      return 'number';
    case 'binary': {
      single(node.left);
      single(node.right);
      if (node.operator === '??') return 'any';
      if (node.operator === '&') return 'text';
      return ['=', '<>', '<', '<=', '>', '>='].includes(node.operator) ? 'boolean' : 'number';
    }
    case 'call': return checkCall(node);
  }
}

function checkCall(node: Extract<Node, { kind: 'call' }>): Type {
  const info = functionInfo(node.name);
  const nameEnd = node.start + node.name.length;
  if (!info) {
    const meant = closest(node.name);
    throw new FormulaError(`There is no function ${node.name}${meant ? `. Do you mean ${meant}?` : ''}`, node.start, nameEnd);
  }
  const { least, most } = counts(info);
  if (node.args.length < least || node.args.length > most) throw new FormulaError(`Use it like this: ${signature(info)}`, node.start, nameEnd);
  for (const [index, arg] of node.args.entries()) {
    const { kind } = parameterAt(info, index);
    if (kind === 'grid') check(arg);
    else single(arg);
  }
  return info.returns;
}

export function counts({ parameters }: FunctionInfo): { least: number; most: number } {
  const needed = parameters.filter(({ optional }) => !optional).length;
  return { least: needed, most: parameters.at(-1)?.many ? Infinity : parameters.length };
}

export const parameterAt = ({ parameters }: FunctionInfo, index: number) => parameters[Math.min(index, parameters.length - 1)]!;

/** One value is needed here, so a range is a mistake. */
function single(node: Node): Type {
  const type = check(node);
  if (type === 'grid') throw new FormulaError('A range does not fit here. Use it in a function, such as SUM', node.start, node.end);
  return type;
}
