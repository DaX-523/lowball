import { writeFileSync } from 'node:fs';
import { FUNCTIONS, signature } from './functions/index.ts';
import { OPERATORS } from './operators.ts';
import { ERROR_CODES } from './values.ts';

const row = (...cells: string[]) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`;
const code = (text: string) => `\`${text}\``;

/** The whole reference, made from the same tables that the program uses. */
export function reference(): string {
  const strengths = [...new Set(OPERATORS.map(({ binds }) => binds))].sort((a, b) => b - a);
  const groups = [...new Set(FUNCTIONS.map(({ group }) => group))];
  return [
    '# Reference',
    '',
    '<!-- Made by "npm run docs". Do not edit it by hand. -->',
    '',
    `${OPERATORS.length} operators and ${FUNCTIONS.length} functions.`,
    '',
    '## Operators',
    '',
    'The first ones bind tightest.',
    '',
    row('Operator', 'What it does', 'Example'),
    row('---', '---', '---'),
    ...strengths.flatMap((binds) => OPERATORS.filter((info) => info.binds === binds).map(({ symbol, about, example }) => row(code(symbol), about, code(example)))),
    ...groups.flatMap((group) => [
      '',
      `## ${group}`,
      '',
      row('Function', 'What it does', 'Example'),
      row('---', '---', '---'),
      ...FUNCTIONS.filter((info) => info.group === group).map((info) => row(code(signature(info)), info.about, code(info.example))),
    ]),
    '',
    '## Errors',
    '',
    ERROR_CODES.map(code).join(', '),
    '',
  ].join('\n');
}

if (import.meta.main) {
  const file = process.argv[2];
  if (file) writeFileSync(file, reference());
  else console.log(reference());
}
