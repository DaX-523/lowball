import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import type { Micros } from '@lowball/core/money.ts';
import { calibrate, type Calibration } from '@lowball/core/pricing.ts';
import { defaultHome } from './workspace.ts';

/** `actual / mid` of finished jobs, for each model. Free models have their own ids, so dev mode never mixes with real jobs. */
const Ratios = z.record(z.string(), z.array(z.number().positive()));
const KEEP = 50;

const fileIn = (home: string) => path.join(home, 'calibration.json');

async function readRatios(home: string): Promise<z.infer<typeof Ratios>> {
  try {
    return Ratios.parse(JSON.parse(await fs.readFile(fileIn(home), 'utf8')));
  } catch {
    return {}; // No finished jobs yet, or a broken file. Quotes then use the default range.
  }
}

/** Read once, when bidding starts, so a quote cannot move while the user haggles. */
export async function loadCalibration(home = defaultHome()): Promise<(model: string) => Calibration> {
  const ratios = await readRatios(home);
  return (model) => calibrate(ratios[model] ?? []);
}

export async function saveRatio(model: string, spent: Micros, mid: Micros, home = defaultHome()): Promise<void> {
  if (spent <= 0 || mid <= 0) return;
  const ratios = await readRatios(home);
  ratios[model] = [...(ratios[model] ?? []), spent / mid].slice(-KEEP);
  await fs.mkdir(home, { recursive: true });
  const draft = `${fileIn(home)}.${process.pid}.tmp`;
  await fs.writeFile(draft, `${JSON.stringify(ratios, null, 2)}\n`);
  await fs.rename(draft, fileIn(home));
}
