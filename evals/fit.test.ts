import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { FORMULA } from '../packages/server/calibration.ts';
import { dealsOf } from './deals.ts';
import { explain } from './explain.ts';
import { ratiosOf, START_FILE } from './fit.ts';
import { loadResults, RESULTS_DIR } from './results.ts';
import { splitTasks } from './split.ts';
import { loadTasks } from './tasks.ts';

const start = JSON.parse(fs.readFileSync(START_FILE, 'utf8')) as { formula: number; from: string; ratios: Record<string, number[]> };
const measured = loadResults(RESULTS_DIR, 'measure').find(({ file }) => path.basename(file) === start.from)!;

it('the starting calibration is what the measuring run says, for the formula of today', () => {
  expect(start.formula).toBe(FORMULA);
  // This fails when the formula changes: then raise FORMULA and run npm run evals:fit.
  expect(start.ratios).toEqual(ratiosOf(dealsOf(measured.data)));
});

it('it has never seen a task that the quotes are judged by', async () => {
  const halves = splitTasks(await loadTasks());
  expect(measured.data.tasks.length).toBe(15);
  for (const task of measured.data.tasks) expect(halves[task], task).toBe('fit');
});

it('the sum in a quote is right: with the real numbers in it, it gives the real cost', () => {
  for (const { name, before, allRight } of explain(dealsOf(measured.data))) {
    expect(before, name).toBeGreaterThan(1.5);
    expect(Math.abs(allRight - 1), name).toBeLessThan(0.05);
  }
});
