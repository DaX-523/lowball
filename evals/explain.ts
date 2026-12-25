import { LIKELY_BYTES } from '../packages/core/pricing.ts';
import { costOf, realOf, type Assumed, type DealRecord } from './deals.ts';

/** The numbers of the first formula. They stay here, so that anybody can work out again what was wrong with it. */
export const FIRST_FORMULA = { stepTokens: 1_500, stepOutput: 400 };

export function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** What the first formula assumed about a deal. It counted one step of new text in the first prompt already. */
export function assumedByFirst({ items, startBytes }: DealRecord): Assumed {
  const steps = items.reduce((sum, item) => sum + item.steps, 0);
  const { stepTokens, stepOutput } = FIRST_FORMULA;
  return {
    steps, start: Math.ceil(startBytes / LIKELY_BYTES) + stepTokens, growth: stepTokens,
    output: items.reduce((sum, item) => sum + item.outputTokens, 0) / steps + stepOutput,
  };
}

export type Part = keyof Assumed;
export const PARTS: Part[] = ['output', 'steps', 'start', 'growth'];

export type Explained = {
  name: string;
  deals: number;
  /** The middle deal: assumed, real, and what the estimate would have been if only this one had been right. */
  parts: Record<Part, { assumed: number; real: number; estimate: number }>;
  /** Estimate divided by real cost, in the middle deal. */
  before: number;
  /** The same with all four numbers right. What is left is caching and what the provider charged. */
  allRight: number;
  /** How much of the repeated text really came from the cache. */
  cached: number;
};

export function explain(deals: DealRecord[]): Explained[] {
  return [...Map.groupBy(deals, ({ name }) => name)].map(([name, group]) => {
    const rows = group.map((deal) => ({ deal, assumed: assumedByFirst(deal), real: realOf(deal), spent: deal.spent * 1e6 }));
    const ratio = (pick: (row: (typeof rows)[number]) => Assumed) => median(rows.map((row) => costOf(pick(row), row.deal.prices) / row.spent));
    return {
      name, deals: group.length,
      before: ratio(({ assumed }) => assumed),
      allRight: ratio(({ real }) => real),
      parts: Object.fromEntries(PARTS.map((part) => [part, {
        assumed: median(rows.map(({ assumed }) => assumed[part])), real: median(rows.map(({ real }) => real[part])),
        estimate: ratio(({ assumed, real }) => ({ ...assumed, [part]: real[part] })),
      }])) as Explained['parts'],
      cached: median(group.flatMap(({ calls }) => {
        const repeated = calls.slice(1).reduce((sum, _call, index) => sum + calls[index]!.input, 0);
        return repeated > 0 ? [Math.min(1, calls.slice(1).reduce((sum, call) => sum + call.cached, 0) / repeated)] : [];
      })),
    };
  });
}
