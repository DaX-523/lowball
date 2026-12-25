import { readFileSync } from 'node:fs';
import { check } from './check.ts';
import { sheetFromCsv, sheetToCsv } from './csv.ts';
import { explain, FormulaError } from './errors.ts';
import { evaluate } from './evaluate.ts';
import { format } from './format.ts';
import { parse } from './parser.ts';
import { table } from './table.ts';
import { show } from './values.ts';

const HELP = `Use it like this:

  formula <file.csv>          works out every cell and prints the values as CSV
  formula --table <file.csv>  the same, with straight columns
  formula --tidy "<formula>"  prints a formula in the usual style
  formula --eval "<formula>"  works out one formula`;

/** Returns what to print, and if it went well. */
export function run(args: string[], readFile: (name: string) => string): { text: string; ok: boolean } {
  const [first, second] = args;
  if (first === undefined) return { text: HELP, ok: false };
  if (first === '--tidy' || first === '--eval') {
    const source = (second ?? '').replace(/^=/, '');
    try {
      const tree = parse(source);
      check(tree);
      return { text: first === '--tidy' ? format(tree) : show(evaluate(tree)), ok: true };
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return { text: explain(source, error), ok: false };
    }
  }
  const sheet = sheetFromCsv(readFile(first === '--table' ? (second ?? '') : first));
  const mistakes = [...sheet.cells()].flatMap(({ name }) => (sheet.mistake(name) ? [`${name}: ${sheet.mistake(name)}`] : []));
  return { text: [first === '--table' ? table(sheet) : sheetToCsv(sheet).trimEnd(), ...mistakes].join('\n\n'), ok: mistakes.length === 0 };
}

if (import.meta.main) {
  const { text, ok } = run(process.argv.slice(2), (name) => readFileSync(name, 'utf8'));
  console.log(text);
  process.exitCode = ok ? 0 : 1;
}
