export type Row = {
  /** The line in the file where the row starts, counting from 1. */
  line: number;
  cells: string[];
};

/** Reads the file as one text, because a quoted cell can go on over several lines. */
export function parseCsv(text: string): Row[] {
  const rows: Row[] = [];
  let line = 1;
  let row: Row = { line, cells: [] };
  let cell = '';
  let quoted = false;
  let empty = true;

  const endRow = () => {
    if (!empty) rows.push({ ...row, cells: [...row.cells, cell] });
    row = { line, cells: [] };
    cell = '';
    empty = true;
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '\n') line++;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '\n') {
      endRow();
    } else if (char === '\r' && text[i + 1] === '\n') {
      // The line break itself comes next.
    } else {
      empty = false;
      if (char === '"') quoted = true;
      else if (char === ',') {
        row.cells.push(cell);
        cell = '';
      } else cell += char;
    }
  }
  endRow();
  return rows;
}
