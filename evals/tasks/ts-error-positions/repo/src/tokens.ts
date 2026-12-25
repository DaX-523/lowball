import type { Span } from './ast.ts';
import { FormulaError } from './errors.ts';

export type Token = Span & (
  | { type: 'number'; value: number }
  | { type: 'text'; value: string }
  /** A cell, a function or TRUE and FALSE. The parser knows which. */
  | { type: 'word'; value: string }
  | { type: 'operator'; value: string }
  | { type: 'punctuation'; value: '(' | ')' | ',' | ':' | '%' }
  | { type: 'end' }
);

const SPACE = /[ \t\r\n]+/y;
const NUMBER = /(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/y;
const WORD = /\$?[A-Za-z_][A-Za-z0-9_.]*(\$\d+)?/y;
const TEXT = /"((?:[^"]|"")*)"/y;
/** Longer ones come first, or `<=` would be read as `<` and `=`. */
const OPERATOR = /<>|<=|>=|[=<>&+\-*/^]/y;
const PUNCTUATION = /[(),:%]/y;

/** Cuts a formula into tokens. The text comes without the `=` that a cell starts with. */
export function tokenize(text: string): Token[] {
  // Comments mean nothing, so they go first.
  const source = text.replaceAll(/\/\*.*?\*\//gs, ' ');
  const tokens: Token[] = [];
  let at = 0;
  const read = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    return pattern.exec(source);
  };

  while (at < source.length) {
    const skipped = read(SPACE);
    if (skipped) {
      at += skipped[0].length;
      continue;
    }
    if (source.startsWith('/*', at)) throw new FormulaError('This comment has no end', at, at + 2);

    const start = at;
    const add = (length: number, token: { type: Token['type']; value?: unknown }) => {
      at += length;
      tokens.push({ ...token, start, end: at } as Token);
    };
    const number = read(NUMBER);
    if (number) {
      add(number[0].length, { type: 'number', value: Number(number[0]) });
      continue;
    }
    const word = read(WORD);
    if (word) {
      add(word[0].length, { type: 'word', value: word[0] });
      continue;
    }
    const quoted = read(TEXT);
    if (quoted) {
      add(quoted[0].length, { type: 'text', value: quoted[1]!.replaceAll('""', '"') });
      continue;
    }
    if (source[at] === '"') throw new FormulaError('This text has no closing "', at, source.length);
    const operator = read(OPERATOR);
    if (operator) {
      add(operator[0].length, { type: 'operator', value: operator[0] });
      continue;
    }
    const punctuation = read(PUNCTUATION);
    if (punctuation) {
      add(1, { type: 'punctuation', value: punctuation[0] });
      continue;
    }
    throw new FormulaError(`"${String.fromCodePoint(source.codePointAt(at)!)}" has no meaning here`, at, at + 1);
  }
  tokens.push({ type: 'end', start: source.length, end: source.length });
  return tokens;
}
