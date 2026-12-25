import type { Receipt } from '@lowball/core/events.ts';
import type { Micros } from '@lowball/core/money.ts';
import type { Deal, JobResult } from './jobs.ts';

export type { Receipt };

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
    summary: end.status === 'finished' ? end.report.summary : null,
    endedEarly: whyEarly(end),
    steps: result.steps,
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

function whyEarly(end: JobResult['end']): string | null {
  if (end.status === 'finished') return null;
  if (end.status === 'failed') return end.error;
  if (end.reason === 'busy') return end.why;
  return {
    limit: 'The next call could cross the limit.',
    repeat: 'The agent kept doing the same thing.',
    user: 'You stopped it.',
    cancelled: 'You stopped it.',
    restart: 'Lowball was restarted.',
    steps: 'It used all of its steps.',
    no_finish: 'The agent stopped without a report.',
  }[end.reason];
}
