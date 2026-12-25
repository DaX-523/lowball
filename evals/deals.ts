import type { BidItem, ModelPrices, Quote } from '../packages/core/pricing.ts';
import { ratesAt } from '../packages/core/pricing.ts';
import type { CallRecord } from '../packages/server/meter.ts';
import { isDeal, modesOf, runKey, type Mode, type Results } from './results.ts';

/** One finished deal with everything that a quote is made from, and every call that it really took. */
export type DealRecord = {
  task: string;
  mode: Mode;
  model: string;
  name: string;
  items: BidItem[];
  startBytes: number;
  /** Bytes of the likely files that are not in the first message. */
  unseenBytes: number;
  prices: ModelPrices;
  quote: Quote;
  spent: number;
  finished: boolean;
  calls: CallRecord[];
  /** The bidder's own call: how many tokens it counts for how many bytes. */
  bidCalls: CallRecord[];
};

/** A result that was counted in two modes was paid for once, so it is here once. */
export function dealsOf(results: Results): DealRecord[] {
  return results.tasks.flatMap((task) => modesOf(results).flatMap((mode) => {
    const run = results.runs[runKey(task, mode)];
    const quote = results.quotes[task];
    if (!isDeal(run) || run.sameAsFull || !run.calls || !quote) return [];
    const bid = quote.bids.find(({ model }) => model === run.model)!;
    const dropped = new Set(run.dropped.map(({ title }) => title));
    return [{
      task, mode, model: run.model, name: run.name, items: bid.items.filter(({ title }) => !dropped.has(title)), startBytes: bid.startBytes,
      unseenBytes: (quote.files ?? []).reduce((sum, { bytes, shown }) => sum + Math.max(0, bytes - shown), 0),
      prices: run.prices, quote: run.quote, spent: run.spent, finished: run.endedEarly === null, calls: run.calls, bidCalls: quote.calls?.[run.model] ?? [],
    }];
  }));
}

/** The five things that a quote assumes about a job. */
export type Assumed = {
  steps: number;
  /** Tokens in the first prompt. */
  start: number;
  /** Tokens that each step adds to the context. */
  growth: number;
  /** Tokens written per step, thinking included. */
  output: number;
};

export function realOf({ calls }: DealRecord): Assumed {
  const [first, last] = [calls[0]!, calls.at(-1)!];
  return {
    steps: calls.length,
    start: first.input,
    growth: calls.length > 1 ? Math.max(0, last.input - first.input) / (calls.length - 1) : 0,
    output: calls.reduce((sum, call) => sum + call.output, 0) / calls.length,
  };
}

/** What a job with these numbers costs in picos, if everything repeated comes from the cache. The same sum as in a quote. */
export function costOf({ steps, start, growth, output }: Assumed, prices: ModelPrices): number {
  let sum = 0;
  for (let step = 0; step < steps; step++) {
    const seen = step === 0 ? 0 : start + (step - 1) * growth;
    const context = start + step * growth;
    const rates = ratesAt(prices, context);
    sum += seen * rates.repeated + (context - seen) * rates.fresh + output * rates.output;
  }
  return sum;
}
