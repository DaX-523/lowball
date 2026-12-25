import { readRef, showRef, type CellRef, type Node } from './ast.ts';
import { check } from './check.ts';
import { explain, FormulaError, positionOf } from './errors.ts';
import { evaluate, type Cells } from './evaluate.ts';
import { format } from './format.ts';
import { functionInfo } from './functions/index.ts';
import { walk } from './ast.ts';
import { parse } from './parser.ts';
import { cellsIn, keyOf, referencesOf, shift } from './references.ts';
import { simplify } from './simplify.ts';
import { error, isGrid, type Scalar } from './values.ts';

type Cell = {
  /** What somebody typed. */
  input: string;
  /** For a formula: the tree as it was written, the smaller one, and the cells it reads. */
  formula: { tree: Node; fast: Node; reads: Set<string>; volatile: boolean } | null;
  value: Scalar;
  /** Why the formula cannot be read, with a marker. */
  mistake: string | null;
};

const EMPTY: Cells['cell'] = () => null;

export class Sheet {
  readonly #cells = new Map<string, Cell>();
  /** From a cell to the formulas that read it. */
  readonly #readers = new Map<string, Set<string>>();

  /** Puts something into a cell, and works out everything that depends on it. `''` empties it. */
  set(name: string, input: string): void {
    const key = keyOf(refOf(name));
    this.#forget(key);
    if (input !== '') this.#cells.set(key, this.#read(key, input));
    this.#update(key);
  }

  get(name: string): Scalar {
    return this.#cells.get(keyOf(refOf(name)))?.value ?? null;
  }

  input(name: string): string {
    return this.#cells.get(keyOf(refOf(name)))?.input ?? '';
  }

  /** The mistake in a formula, or null. */
  mistake(name: string): string | null {
    return this.#cells.get(keyOf(refOf(name)))?.mistake ?? null;
  }

  /** Copies a cell. The cells in its formula move along, except where a `$` holds them. */
  copy(from: string, to: string): void {
    const [source, target] = [refOf(from), refOf(to)];
    const cell = this.#cells.get(keyOf(source));
    const input = cell?.formula ? `=${format(shift(cell.formula.tree, target.column - source.column, target.row - source.row))}` : (cell?.input ?? '');
    this.set(to, input);
  }

  /** Works out formulas such as TODAY() again, and all that depends on them. */
  refresh(): void {
    for (const [key, { formula }] of this.#cells) if (formula?.volatile) this.#update(key);
  }

  /** The last column and the last row that hold something. */
  size(): { columns: number; rows: number } {
    const refs = [...this.#cells.keys()].map((key) => key.split(':').map(Number) as [number, number]);
    return { columns: Math.max(0, ...refs.map(([column]) => column)), rows: Math.max(0, ...refs.map(([, row]) => row)) };
  }

  /** All cells that hold something, row by row. */
  *cells(): Generator<{ name: string; input: string; value: Scalar }> {
    const { columns, rows } = this.size();
    if (columns === 0) return;
    const corner = { column: 1, row: 1, fixedColumn: false, fixedRow: false };
    for (const ref of cellsIn(corner, { ...corner, column: columns, row: rows })) {
      const cell = this.#cells.get(keyOf(ref));
      if (cell) yield { name: showRef(ref), input: cell.input, value: cell.value };
    }
  }

  #read(key: string, input: string): Cell {
    if (!input.startsWith('=')) return { input, formula: null, value: constant(input), mistake: null };
    try {
      const tree = parse(input.slice(1));
      if (check(tree) === 'grid') throw new FormulaError('A cell holds one value, not a range', tree.start, tree.end);
      const reads = referencesOf(tree);
      for (const read of reads) this.#readers.set(read, (this.#readers.get(read) ?? new Set()).add(key));
      const volatile = [...walk(tree)].some((node) => node.kind === 'call' && functionInfo(node.name)?.volatile);
      return { input, formula: { tree, fast: simplify(tree), reads, volatile }, value: null, mistake: null };
    } catch (problem) {
      if (!(problem instanceof FormulaError)) throw problem;
      // The parser does not see the `=`, but the person who reads this does.
      const { line, column } = positionOf(input.slice(1), problem.start);
      return { input, formula: null, value: error('#NAME?'), mistake: explain(input, problem, { line, column: column + 1 }) };
    }
  }

  #forget(key: string): void {
    for (const read of this.#cells.get(key)?.formula?.reads ?? []) this.#readers.get(read)?.delete(key);
    this.#cells.delete(key);
  }

  /** Works out a cell and its readers, each one after all that it needs. */
  #update(changed: string): void {
    const order: string[] = [];
    const state = new Map<string, 'open' | 'done'>();
    const circular = new Set<string>();
    const visit = (key: string, path: string[]) => {
      if (state.get(key) === 'done') return;
      if (state.get(key) === 'open') {
        for (const member of path.slice(path.indexOf(key))) circular.add(member);
        return;
      }
      state.set(key, 'open');
      for (const reader of this.#readers.get(key) ?? []) visit(reader, [...path, key]);
      state.set(key, 'done');
      order.unshift(key);
    };
    visit(changed, []);

    for (const key of circular) this.#cells.get(key)!.value = error('#CYCLE!');
    for (const key of order) {
      const cell = this.#cells.get(key);
      if (!cell?.formula || circular.has(key)) continue;
      const value = evaluate(cell.formula.fast, this.#source);
      cell.value = isGrid(value) ? error('#VALUE!') : value;
    }
  }

  readonly #source: Cells = {
    cell: (ref) => this.#cells.get(keyOf(ref))?.value ?? EMPTY(ref),
    range: (from, to) => {
      const rows: Scalar[][] = [];
      for (let row = from.row; row <= to.row; row++) {
        const cells: Scalar[] = [];
        for (let column = from.column; column <= to.column; column++) cells.push(this.#cells.get(`${column}:${row}`)?.value ?? null);
        rows.push(cells);
      }
      return rows;
    },
  };
}

function refOf(name: string): CellRef {
  const ref = readRef(name);
  if (!ref) throw new RangeError(`"${name}" is not a cell`);
  return ref;
}

/** What a cell holds that is not a formula. A `'` in front makes it a text, whatever it looks like. */
export function constant(input: string): Scalar {
  if (input.startsWith("'")) return input.slice(1);
  const text = input.trim();
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === 'true';
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text);
  const percent = /^([+-]?\d+(\.\d+)?)\s*%$/.exec(text);
  return percent ? Number(percent[1]) / 100 : input;
}
