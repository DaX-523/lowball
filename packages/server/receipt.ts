import type { Micros } from '@lowball/core/money.ts';
import type { Quote } from '@lowball/core/pricing.ts';
import type { Deal, JobResult } from './jobs.ts';

type Status = 'done' | 'partial' | 'not_done' | 'not_reported';

/** What was done, what was skipped and what it cost. The screen adds nothing to this. */
export type Receipt = {
  items: Array<{ title: string; status: Status; note?: string }>;
  notIncluded: string[];
  tests: { before: boolean | null; after: boolean | null; verdict: string };
  /** Scouting and bids. Paid apart from the deal. */
  quoteCost: Micros;
  workCost: Micros;
  total: Micros;
  limit: Micros;
  left: Micros;
  likely: Quote | null;
  /** Calls that cost more than the meter held back. This should be 0, and is never hidden. */
  reserveMisses: number;
  tools: Record<string, number>;
  /** Dev mode: free models, charged at the prices of the paid ones. Nobody paid this. */
  testPrices: boolean;
};

export function makeReceipt(deal: Deal, result: JobResult, quoteCost: Micros, testPrices: boolean): Receipt {
  const { end } = result;
  const reported = end.status === 'finished' ? end.report.items : [];
  return {
    items: deal.items.map(({ id, title }) => {
      const entry = reported.find((item) => item.id === id);
      return { title, status: entry?.status ?? 'not_reported', ...(entry?.note && { note: entry.note }) };
    }),
    notIncluded: deal.notIncluded,
    tests: { before: result.before?.passed ?? null, after: result.after?.passed ?? null, verdict: result.verdict },
    quoteCost,
    workCost: result.spent,
    total: quoteCost + result.spent,
    limit: result.limit,
    left: result.limit - result.spent,
    likely: deal.quote,
    reserveMisses: result.misses.length,
    tools: result.tools,
    testPrices,
  };
}
