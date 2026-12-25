import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import type { Micros } from '@lowball/core/money.ts';
import { calibrate, JOBS_NEEDED, type Calibration } from '@lowball/core/pricing.ts';
import start from './calibration.start.json' with { type: 'json' };
import { defaultHome } from './workspace.ts';

/**
 * `actual / plan` of finished jobs, for each model. Free models have their own ids, so dev mode never
 * mixes with real jobs. `formula` is there because ratios of another formula mean something else:
 * change it together with `planCalls`, and everybody starts to learn again.
 */
export const FORMULA = 1;
const Ratios = z.record(z.string(), z.array(z.number().positive()));
const Saved = z.object({ formula: z.literal(FORMULA), ratios: Ratios });
type Ratios = z.output<typeof Ratios>;
const KEEP = 50;

/** What the evals have measured, for models that this computer knows nothing about yet. Made by `npm run evals:fit`. */
const START: Ratios = start.formula === FORMULA ? start.ratios : {};
export const startCalibration = (model: string): Calibration => calibrate(START[model] ?? []);

const fileIn = (home: string) => path.join(home, 'calibration.json');

async function readRatios(home: string): Promise<Ratios> {
  try {
    return Saved.parse(JSON.parse(await fs.readFile(fileIn(home), 'utf8'))).ratios;
  } catch {
    return {}; // No finished jobs yet, a broken file, or one for an older formula.
  }
}

/** Read once, when bidding starts, so a quote cannot move while the user haggles. */
export async function loadCalibration(home = defaultHome()): Promise<(model: string) => Calibration> {
  const ratios = await readRatios(home);
  return (model) => {
    const own = ratios[model] ?? [];
    return own.length >= JOBS_NEEDED ? calibrate(own) : startCalibration(model);
  };
}

export async function saveRatio(model: string, spent: Micros, plan: Micros, home = defaultHome()): Promise<void> {
  if (!(spent > 0 && plan > 0)) return;
  const ratios = await readRatios(home);
  ratios[model] = [...(ratios[model] ?? []), spent / plan].slice(-KEEP);
  await fs.mkdir(home, { recursive: true });
  const draft = `${fileIn(home)}.${process.pid}.tmp`;
  await fs.writeFile(draft, `${JSON.stringify({ formula: FORMULA, ratios }, null, 2)}\n`);
  await fs.rename(draft, fileIn(home));
}
