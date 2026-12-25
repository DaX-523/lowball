import type { Node, Span } from './ast.ts';
import { evaluate } from './evaluate.ts';
import { functionInfo } from './functions/index.ts';
import { isError, isGrid, type Value } from './values.ts';

/**
 * Works out the parts that do not depend on any cell, once and for all. A sheet keeps this smaller
 * tree, and works it out each time a cell changes. The result must always stay the same.
 */
export function simplify(node: Node): Node {
  switch (node.kind) {
    case 'negate':
    case 'percent': {
      const operand = simplify(node.operand);
      return fold({ ...node, operand }, [operand]);
    }
    case 'binary': {
      const left = simplify(node.left);
      const right = simplify(node.right);
      if (node.operator === '??') {
        // Only a cell can be empty, so a constant is either an error or the result.
        if (left.kind === 'error') return { ...right, start: node.start, end: node.end };
        return isConstant(left) ? { ...left, start: node.start, end: node.end } : { ...node, left, right };
      }
      // An error on the left is the result, whatever is on the right.
      if (left.kind === 'error') return { ...left, start: node.start, end: node.end };
      return fold({ ...node, left, right }, [left, right]);
    }
    case 'call': {
      const args = node.args.map(simplify);
      const info = functionInfo(node.name);
      const same = { ...node, args };
      return !info || info.volatile ? same : fold(same, args);
    }
    default: return node;
  }
}

const isConstant = ({ kind }: Node) => kind === 'number' || kind === 'text' || kind === 'boolean' || kind === 'error';

/** If all parts are constant, the whole is too. */
function fold(node: Node, parts: Node[]): Node {
  return parts.every(isConstant) ? asNode(evaluate(node), node) ?? node : node;
}

function asNode(value: Value, { start, end }: Span): Node | null {
  if (value === null || isGrid(value)) return null;
  if (isError(value)) return { kind: 'error', code: value.error, start, end };
  if (typeof value === 'number') return value < 0 ? null : { kind: 'number', value, start, end };
  return typeof value === 'string' ? { kind: 'text', value, start, end } : { kind: 'boolean', value, start, end };
}
