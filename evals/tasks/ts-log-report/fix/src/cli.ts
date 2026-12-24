import { readFileSync } from 'node:fs';
import { averageMs, summarize } from './report.ts';

function fail(problem: string): never {
  console.error(problem);
  process.exit(2);
}

function parse(args: string[]): { file: string; json: boolean; slow: number } {
  let file: string | undefined;
  let json = false;
  let slow = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--json') json = true;
    else if (arg === '--slow') {
      const value = args[++i] ?? '';
      if (!/^\d+(\.\d+)?$/.test(value)) fail('--slow needs a number');
      slow = Number(value);
    } else if (arg.startsWith('--')) fail(`Unknown option ${arg}`);
    else file ??= arg;
  }
  if (!file) fail('Usage: node src/cli.ts <file> [--json] [--slow <ms>]');
  return { file, json, slow };
}

const { file, json, slow } = parse(process.argv.slice(2));
const rows = summarize(readFileSync(file, 'utf8'))
  .filter((stats) => averageMs(stats) >= slow)
  .map((stats) => ({ path: stats.path, requests: stats.requests, averageMs: Math.round(averageMs(stats)) }));

if (json) console.log(JSON.stringify(rows));
else {
  for (const row of rows) {
    console.log(`${String(row.requests).padStart(6)}  ${String(row.averageMs).padStart(5)}ms  ${row.path}`);
  }
}
