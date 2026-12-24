import { readFileSync } from 'node:fs';
import { averageMs, summarize } from './report.ts';

const [file] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node src/cli.ts <file>');
  process.exit(2);
}

for (const stats of summarize(readFileSync(file, 'utf8'))) {
  console.log(`${String(stats.requests).padStart(6)}  ${String(Math.round(averageMs(stats))).padStart(5)}ms  ${stats.path}`);
}
