import { parseRate, picosToMicros, scaleUp, type Micros, type Picos } from './money.ts';

export type Kind = 'core' | 'tests' | 'docs' | 'cleanup';

export type BidItem = {
  id: string;
  title: string;
  kind: Kind;
  steps: number;
  outputTokens: number;
};

// ---------------------------------------------------------------- what a model charges

type Rates = { input: Picos; output: Picos; cacheRead: Picos | null; cacheWrite: Picos | null };

/** `raised` prices apply from a prompt size up. Haiku, for example, costs five times more from 100,000 tokens. */
export type ModelPrices = Rates & { raised: Array<Partial<Rates> & { from: number }> };

type PriceList = {
  supported_parameters?: string[];
  pricing?: Record<string, unknown> & { overrides?: Array<Record<string, unknown>> };
};

/** Reads one entry of OpenRouter's model list. null means this model cannot bid: it has no price, or no tools. */
export function readPrices(model: PriceList): ModelPrices | null {
  const { pricing, supported_parameters: can = [] } = model;
  const input = parseRate(pricing?.prompt);
  const output = parseRate(pricing?.completion);
  if (!pricing || input === null || output === null || !can.includes('tools')) return null;
  const raised = (pricing.overrides ?? []).map((override) => {
    const rates: ModelPrices['raised'][number] = {
      // Some prices change by the hour instead of by size. Those could apply to any call.
      from: typeof override.min_prompt_tokens === 'number' ? override.min_prompt_tokens : 0,
    };
    const set = (name: keyof Rates, value: unknown) => {
      const rate = parseRate(value);
      if (rate !== null) rates[name] = rate;
    };
    set('input', override.prompt);
    set('output', override.completion);
    set('cacheRead', override.input_cache_read);
    set('cacheWrite', override.input_cache_write);
    return rates;
  });
  return {
    input,
    output,
    cacheRead: parseRate(pricing.input_cache_read),
    cacheWrite: parseRate(pricing.input_cache_write),
    raised,
  };
}

export type CallRates = {
  /** Text the model has not seen before. */
  fresh: Picos;
  /** Text that was already in the last call. */
  repeated: Picos;
  output: Picos;
  /** The most any input token can cost. The meter uses this one. */
  dearestInput: Picos;
};

/** The prices for a prompt of this size. If more than one could apply, the dearest counts. */
export function ratesAt(prices: ModelPrices, promptTokens: number): CallRates {
  const sets = [prices, ...prices.raised.filter((rates) => promptTokens >= rates.from)];
  const dearest = (name: keyof Rates): Picos | null => {
    const found = sets.flatMap((rates) => rates[name] ?? []);
    return found.length > 0 ? Math.max(...found) : null;
  };
  const input = dearest('input')!;
  const cacheRead = dearest('cacheRead');
  const cacheWrite = dearest('cacheWrite');
  return {
    fresh: cacheWrite ?? input,
    repeated: cacheRead ?? input,
    output: dearest('output')!,
    dearestInput: Math.max(input, cacheWrite ?? 0, cacheRead ?? 0),
  };
}

// ---------------------------------------------------------------- what a job should cost

/** Context added per step: the reply, plus the results of its tool calls. */
export const STEP_TOKENS = 1_500;
/** Output per step on top of the bid: thinking and tool calls. */
const STEP_OUTPUT = 400;
/** The meter refuses a call that would get less room than this for its answer. */
export const MIN_OUTPUT_TOKENS = 1_000;
/** Text that does not exist yet counts as 4 bytes per token. The meter's worst case is 2. */
export const LIKELY_BYTES = 4;
export const WORST_BYTES = 2;
/** With less than this, the wrap-up message comes too early on most exact quotes. */
const MIN_LIMIT_RATIO = 1.5;

/**
 * What finished jobs say about the plan. `middle` corrects it: the middle one of all real costs
 * divided by the plan. `low` and `high` are the spread around that corrected number.
 */
export type Calibration = { middle: number; low: number; high: number };
export const DEFAULT_CALIBRATION: Calibration = { middle: 1, low: 0.7, high: 1.6 };
export const JOBS_NEEDED = 5;

/** Learns from finished jobs. `ratios` are `actual / plan` for one model, never `actual / mid`: `mid` is corrected already. */
export function calibrate(ratios: number[]): Calibration {
  if (ratios.length < JOBS_NEEDED) return DEFAULT_CALIBRATION;
  const sorted = ratios.toSorted((a, b) => a - b);
  const percentile = (share: number) => {
    const at = (sorted.length - 1) * share;
    const below = sorted[Math.floor(at)]!;
    return below + (sorted[Math.ceil(at)]! - below) * (at % 1);
  };
  const middle = percentile(0.5);
  return { middle, low: percentile(0.2) / middle, high: percentile(0.8) / middle };
}

export type PricedModel = {
  prices: ModelPrices;
  /** Size of the first prompt: rules, tool definitions, brief and likely files. */
  startBytes: number;
};

export type PlannedCall = { cost: Picos; holdBack: Picos; contextTokens: number; outputTokens: number };

/** What the meter keeps for a call: its worst-case input, and room for an answer. By default the least it accepts. */
export const holdBack = (prices: ModelPrices, worstInput: number, outputTokens = MIN_OUTPUT_TOKENS): Picos => {
  const rates = ratesAt(prices, worstInput);
  return worstInput * rates.dearestInput + outputTokens * rates.output;
};

/** The longest reply this work is planned to need. */
export const plannedReply = (items: BidItem[]): number => {
  const steps = items.reduce((sum, item) => sum + item.steps, 0);
  return Math.ceil(items.reduce((sum, item) => sum + item.outputTokens, 0) / steps) + STEP_OUTPUT;
};

/** One entry for each model call we expect, with its likely cost and what the meter will hold back for it. */
export function planCalls(items: BidItem[], model: PricedModel): PlannedCall[] {
  const steps = items.reduce((sum, item) => sum + item.steps, 0);
  const output = items.reduce((sum, item) => sum + item.outputTokens, 0) + steps * STEP_OUTPUT;
  const start = Math.ceil(model.startBytes / LIKELY_BYTES);
  const worstStep = (STEP_TOKENS * LIKELY_BYTES) / WORST_BYTES;

  return Array.from({ length: steps }, (_, index) => {
    const seen = index === 0 ? 0 : start + index * STEP_TOKENS;
    const contextTokens = start + (index + 1) * STEP_TOKENS;
    // Shares out the output in whole tokens that add up to exactly the total.
    const outputTokens = Math.floor((output * (index + 1)) / steps) - Math.floor((output * index) / steps);
    const rates = ratesAt(model.prices, contextTokens);
    const worstInput = (index === 0 ? Math.ceil(model.startBytes / WORST_BYTES) : seen) + worstStep;
    return {
      cost: seen * rates.repeated + (contextTokens - seen) * rates.fresh + outputTokens * rates.output,
      holdBack: holdBack(model.prices, worstInput),
      contextTokens,
      outputTokens,
    };
  });
}

/**
 * `low` to `high` is the likely cost. `limit` is the most the job can cost, and the price of the deal.
 * `plan` is what the formula says before anything learned is applied. Calibration compares with it.
 */
export type Quote = { low: Micros; mid: Micros; high: Micros; limit: Micros; plan: Micros };

export function price(items: BidItem[], model: PricedModel, calibration: Calibration = DEFAULT_CALIBRATION): Quote {
  // Recordings from before the middle was learned do not have it.
  const { middle = 1, low, high } = calibration;
  // The hold-back is not corrected. It is about the worst case, not about the likely one.
  const limitRatio = Math.max(high, MIN_LIMIT_RATIO) * middle;
  let before: Picos = 0;
  let limit: Micros = 0;
  for (const call of planCalls(items, model)) {
    limit = Math.max(limit, scaleUp(picosToMicros(before), limitRatio) + picosToMicros(call.holdBack));
    before += call.cost;
  }
  const plan = picosToMicros(before);
  const mid = scaleUp(plan, middle);
  const most = scaleUp(mid, high);
  return { low: scaleUp(mid, low), mid, high: most, limit: Math.max(limit, most), plan };
}
