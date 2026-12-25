import { columnName } from './ast.ts';
import { Sheet } from './sheet.ts';
import { show } from './values.ts';

/** Reads CSV with quotes, so a cell can hold commas and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]!;
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (text[at + 1] === '"') { cell += '"'; at++; }
      else quoted = false;
    } else if (letter === '"' && cell === '') quoted = true;
    else if (letter === ',') endCell();
    else if (letter === '\n') endRow();
    else if (letter !== '\r') cell += letter;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

const quote = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export function sheetFromCsv(text: string): Sheet {
  const sheet = new Sheet();
  for (const [row, cells] of parseCsv(text).entries()) {
    for (const [column, input] of cells.entries()) if (input !== '') sheet.set(`${columnName(column + 1)}${row + 1}`, input);
  }
  return sheet;
}

/** The values, or what was typed. */
export function sheetToCsv(sheet: Sheet, what: 'values' | 'inputs' = 'values'): string {
  const { columns, rows } = sheet.size();
  const line = (row: number) => Array.from({ length: columns }, (_, column) => {
    const name = `${columnName(column + 1)}${row}`;
    return quote(what === 'values' ? show(sheet.get(name)) : sheet.input(name));
  }).join(',');
  return Array.from({ length: rows }, (_, row) => `${line(row + 1)}\n`).join('');
}
