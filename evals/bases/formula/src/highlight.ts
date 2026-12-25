import { readRef } from './ast.ts';
import { FormulaError } from './errors.ts';
import { functionInfo } from './functions/index.ts';
import { tokenize, type Token } from './tokens.ts';

export type Colour = 'number' | 'text' | 'cell' | 'function' | 'operator' | 'plain' | 'comment' | 'mistake';
/** One piece of the formula in one colour. All pieces together are the whole text. */
export type Piece = { text: string; colour: Colour };

function colourOf(token: Token): Colour {
  switch (token.type) {
    case 'number':
    case 'text':
    case 'operator': return token.type;
    case 'word': {
      if (functionInfo(token.value.toUpperCase())) return 'function';
      if (/^(true|false)$/i.test(token.value)) return 'number';
      return readRef(token.value) ? 'cell' : 'mistake';
    }
    default: return 'plain';
  }
}

/** For an editor. It also works while somebody is still typing: what cannot be read is one mistake up to the end. */
export function highlight(source: string): Piece[] {
  let tokens: Token[];
  let end = source.length;
  try {
    tokens = tokenize(source);
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    end = error.start;
    tokens = tokenize(source.slice(0, end));
  }
  const pieces: Piece[] = [];
  let at = 0;
  const add = (to: number, colour: Colour) => {
    if (to > at) pieces.push({ text: source.slice(at, to), colour });
    at = Math.max(at, to);
  };
  for (const token of tokens) {
    // Between two tokens there are only spaces and comments.
    if (source.slice(at, token.start).includes('/*')) add(token.start, 'comment');
    else add(token.start, 'plain');
    add(token.end, colourOf(token));
  }
  add(end, 'plain');
  add(source.length, 'mistake');
  return pieces;
}
