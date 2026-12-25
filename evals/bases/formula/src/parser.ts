import { readRef, type CellRef, type Node } from './ast.ts';
import { FormulaError } from './errors.ts';
import { NEGATE_BINDS, operatorInfo, type BinaryOperator } from './operators.ts';
import { tokenize, type Token } from './tokens.ts';

/** Deeper than this is not a formula that a person wrote. */
const MAX_DEPTH = 100;

/** Turns the text of a formula, without its `=`, into a tree. */
export function parse(source: string): Node {
  const parser = new Parser(tokenize(source));
  const node = parser.expression(0);
  parser.end();
  return node;
}

class Parser {
  readonly #tokens: Token[];
  #at = 0;
  #depth = 0;

  constructor(tokens: Token[]) {
    this.#tokens = tokens;
  }

  /** Reads as long as the operators bind tighter than `least`. */
  expression(least: number): Node {
    if (++this.#depth > MAX_DEPTH) throw new FormulaError('This formula is nested too deep', this.#next.start, this.#next.end);
    let left = this.#prefix();
    for (;;) {
      const token = this.#next;
      if (token.type !== 'operator') break;
      const info = operatorInfo(token.value);
      if (!info || info.binds <= least) break;
      this.#at++;
      const right = this.expression(info.rightFirst ? info.binds - 0.1 : info.binds);
      left = { kind: 'binary', operator: token.value as BinaryOperator, left, right, operatorAt: token.start, start: left.start, end: right.end };
    }
    this.#depth--;
    return left;
  }

  end(): void {
    const token = this.#next;
    if (token.type !== 'end') throw new FormulaError(`The formula should end before ${describe(token)}`, token.start, token.end);
  }

  get #next(): Token {
    return this.#tokens[this.#at]!;
  }

  #prefix(): Node {
    const token = this.#next;
    if (token.type === 'operator' && (token.value === '-' || token.value === '+')) {
      this.#at++;
      const operand = this.expression(NEGATE_BINDS);
      return token.value === '+' ? { ...operand, start: token.start } : { kind: 'negate', operand, start: token.start, end: operand.end };
    }
    let node = this.#value();
    while (this.#is('%')) {
      const { end } = this.#tokens[this.#at++]!;
      node = { kind: 'percent', operand: node, start: node.start, end };
    }
    return node;
  }

  #value(): Node {
    const token = this.#next;
    const { start, end } = token;
    switch (token.type) {
      case 'number':
        this.#at++;
        return { kind: 'number', value: token.value, start, end };
      case 'text':
        this.#at++;
        return { kind: 'text', value: token.value, start, end };
      case 'word':
        this.#at++;
        return this.#word(token.value, start, end);
      case 'punctuation':
        if (token.value === '(') return this.#brackets(start);
    }
    throw new FormulaError(token.type === 'end' ? 'The formula ends too early' : `Expected a value, not ${describe(token)}`, start, end);
  }

  #brackets(start: number): Node {
    this.#at++;
    const inside = this.expression(0);
    if (!this.#is(')')) throw new FormulaError('This bracket is never closed', start, start + 1);
    const { end } = this.#tokens[this.#at++]!;
    return { ...inside, start, end };
  }

  #word(word: string, start: number, end: number): Node {
    if (this.#is('(')) return this.#call(word, start);
    const upper = word.toUpperCase();
    if (upper === 'TRUE' || upper === 'FALSE') return { kind: 'boolean', value: upper === 'TRUE', start, end };
    const ref = readRef(word);
    if (!ref) throw new FormulaError(`"${word}" is not a cell or a function`, start, end);
    if (!this.#is(':')) return { kind: 'cell', ref, start, end };
    this.#at++;
    const other = this.#next;
    const to = other.type === 'word' ? readRef(other.value) : null;
    if (!to) throw new FormulaError('A range needs a cell after the ":"', other.start, other.end);
    this.#at++;
    return { kind: 'range', ...inOrder(ref, to), start, end: other.end };
  }

  #call(name: string, start: number): Node {
    const open = this.#tokens[this.#at++]!;
    const args: Node[] = [];
    if (!this.#is(')')) {
      do args.push(this.expression(0));
      while (this.#skip(','));
    }
    if (!this.#is(')')) throw new FormulaError('This bracket is never closed', open.start, open.end);
    const { end } = this.#tokens[this.#at++]!;
    return { kind: 'call', name: name.toUpperCase(), args, start, end };
  }

  #is(value: string): boolean {
    return this.#next.type === 'punctuation' && this.#next.value === value;
  }

  #skip(value: string): boolean {
    if (!this.#is(value)) return false;
    this.#at++;
    return true;
  }
}

/** `C3:A1` means the same as `A1:C3`. */
function inOrder(a: CellRef, b: CellRef): { from: CellRef; to: CellRef } {
  const [left, right] = a.column <= b.column ? [a, b] : [b, a];
  const [top, bottom] = a.row <= b.row ? [a, b] : [b, a];
  return {
    from: { column: left.column, fixedColumn: left.fixedColumn, row: top.row, fixedRow: top.fixedRow },
    to: { column: right.column, fixedColumn: right.fixedColumn, row: bottom.row, fixedRow: bottom.fixedRow },
  };
}

const describe = (token: Token): string => (token.type === 'end' ? 'the end' : `"${token.value}"`);
