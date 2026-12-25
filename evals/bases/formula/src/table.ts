import { columnName } from './ast.ts';
import type { Sheet } from './sheet.ts';
import { isError, show, type Scalar } from './values.ts';

export type TableOptions = {
  /** A longer cell is cut, and ends in "…". */
  maxWidth?: number;
  /** Show the letters of the columns and the numbers of the rows. */
  headers?: boolean;
};

/** Numbers and errors go to the right, like in a real sheet. */
const goesRight = (value: Scalar) => typeof value === 'number' || isError(value);

const cut = (text: string, width: number) => ([...text].length > width ? `${[...text].slice(0, width - 1).join('')}…` : text);
const widthOf = (text: string) => [...text].length;

/** The sheet as text, with straight columns. */
export function table(sheet: Sheet, { maxWidth = 24, headers = true }: TableOptions = {}): string {
  const { columns, rows } = sheet.size();
  const cells = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) => {
    const value = sheet.get(`${columnName(column + 1)}${row + 1}`);
    return { text: cut(show(value).replaceAll(/\s+/g, ' '), maxWidth), right: goesRight(value) };
  }));
  const names = Array.from({ length: columns }, (_, column) => (headers ? columnName(column + 1) : ''));
  const widths = names.map((name, column) => Math.max(widthOf(name), ...cells.map((row) => widthOf(row[column]!.text))));
  const pad = (text: string, width: number, right: boolean) => {
    const space = ' '.repeat(width - widthOf(text));
    return right ? space + text : text + space;
  };
  const numberWidth = String(rows).length;
  const lines = cells.map((row, index) => {
    const line = row.map(({ text, right }, column) => pad(text, widths[column]!, right)).join('  ');
    return headers ? `${String(index + 1).padStart(numberWidth)}  ${line}` : line;
  });
  if (headers && columns > 0) lines.unshift(`${' '.repeat(numberWidth)}  ${names.map((name, column) => pad(name, widths[column]!, false)).join('  ')}`);
  return lines.map((line) => line.trimEnd()).join('\n');
}
