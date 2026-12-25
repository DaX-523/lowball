import { showRef, type Node } from './ast.ts';
import { NEGATE_BINDS, operatorInfo, PERCENT_BINDS } from './operators.ts';

/** Tidy text for a tree, with brackets only where they are needed. Reading it again gives the same tree. */
export function format(node: Node): string {
  switch (node.kind) {
    case 'number': return String(node.value);
    case 'text': return `"${node.value.replaceAll('"', '""')}"`;
    case 'boolean': return node.value ? 'TRUE' : 'FALSE';
    case 'error': return node.code;
    case 'cell': return showRef(node.ref);
    case 'range': return `${showRef(node.from)}:${showRef(node.to)}`;
    case 'negate': return `-${inside(node.operand, NEGATE_BINDS)}`;
    case 'percent': return `${inside(node.operand, PERCENT_BINDS)}%`;
    case 'call': return `${node.name}(${node.args.map(format).join(', ')})`;
    case 'binary': {
      const { binds, rightFirst } = operatorInfo(node.operator)!;
      // On the side that is read first, the same strength needs no brackets.
      const left = inside(node.left, rightFirst ? binds + 0.1 : binds);
      const right = inside(node.right, rightFirst ? binds : binds + 0.1);
      return `${left} ${node.operator} ${right}`;
    }
  }
}

const strength = (node: Node): number =>
  node.kind === 'binary' ? operatorInfo(node.operator)!.binds : node.kind === 'negate' ? NEGATE_BINDS : Infinity;

const inside = (node: Node, needed: number): string => (strength(node) < needed ? `(${format(node)})` : format(node));
