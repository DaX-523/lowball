/** A mistake in the text of a formula. `start` and `end` count characters from the start of the text. */
export class FormulaError extends Error {
  readonly start: number;
  readonly end: number;

  constructor(message: string, start: number, end: number) {
    super(message);
    this.name = 'FormulaError';
    this.start = start;
    this.end = Math.max(end, start + 1);
  }
}

export type Position = { line: number; column: number };

/** Lines and columns count from 1, as in an editor. */
export function positionOf(source: string, offset: number): Position {
  const before = source.slice(0, offset);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: offset - lineStart + 1 };
}

/**
 * The message, the line with the mistake, and a marker below it:
 *
 *   Line 1, column 5: Expected a value
 *   1 + * 2
 *       ^
 */
export function explain(source: string, error: FormulaError): string {
  const { line, column } = positionOf(source, error.start);
  const text = source.split('\n')[line - 1]!.replace(/\r$/, '');
  // A tab stays a tab, so that the marker is below the right character however wide a tab is.
  const indent = text.slice(0, column - 1).replaceAll(/[^\t]/g, ' ');
  const length = Math.max(1, Math.min(error.end - error.start, text.length - column + 1));
  return `Line ${line}, column ${column}: ${error.message}\n${text}\n${indent}${'^'.repeat(length)}`;
}
