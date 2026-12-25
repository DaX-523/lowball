/**
 * npm run evals:fit
 * Works out how far the price formula is off for each model, and saves it as the start of its calibration.
 * It only reads a measuring run, so it only ever sees one half of the tasks. The other half judges the quotes.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { calibrate, price, type Calibration } from '../packages/core/pricing.ts';
import { FORMULA } from '../packages/server/calibration.ts';
import { dealsOf, type DealRecord } from './deals.ts';
import { isComplete, loadResults, RESULTS_DIR } from './results.ts';

export const START_FILE = path.resolve(import.meta.dirname, '../packages/server/calibration.start.json');

/** What the formula of today says about a deal, before anything learned is applied. */
export function planOf({ items, prices, startBytes, fileBytes, bidCalls }: DealRecord): number {
  const counted = bidCalls[0];
  return price(items, { prices, startBytes, fileBytes, ...(counted && counted.input > 0 && { bytesPerToken: counted.bytes / counted.input }) }).plan;
}

/** `actual / plan` for each model. Only finished jobs count, the same as in the app. */
export function ratiosOf(deals: DealRecord[]): Record<string, number[]> {
  const ratios: Record<string, number[]> = {};
  for (const deal of deals) if (deal.finished) (ratios[deal.model] ??= []).push(Math.round((deal.spent / planOf(deal)) * 1000) / 1000);
  return ratios;
}

const inside = (ratio: number, { middle, low, high }: Calibration) => ratio >= middle * low && ratio <= middle * high;

if (import.meta.main) {
  const measured = loadResults(RESULTS_DIR, 'measure').findLast(({ data }) => isComplete(data));
  if (!measured) throw new Error('There is no complete measuring run yet: npm run evals -- --measure');
  const deals = dealsOf(measured.data);
  const ratios = ratiosOf(deals);
  fs.writeFileSync(START_FILE, `${JSON.stringify({ formula: FORMULA, from: path.basename(measured.file), ratios }, null, 2)}\n`);
  for (const [model, all] of Object.entries(ratios)) {
    const { middle, low, high } = calibrate(all);
    // Each job against what the others say about it. That is closer to the truth than all of them together.
    const others = all.filter((ratio, index) => inside(ratio, calibrate(all.filter((_ratio, other) => other !== index)))).length;
    console.log(`${model}: ${all.length} jobs. A job costs ${middle.toFixed(2)} of the plan, and the range is ${low.toFixed(2)} to ${high.toFixed(2)} of that. ${others} of ${all.length} jobs are inside the range that the others give.`);
  }
}
