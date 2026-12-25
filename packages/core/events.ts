import { z } from 'zod';
import type { Voice } from './haggle.ts';

/**
 * Everything the screen knows about a job. The server saves these in order and sends them on, and
 * the screen is built from nothing else. So a reload, a restart and a recording show the same thing.
 */
export const JobState = z.enum([
  'draft', 'scouting', 'bidding', 'haggling', 'installing', 'running', 'paused', 'review', 'applied', 'cancelled', 'failed',
]);
export type JobState = z.output<typeof JobState>;

const amount = z.number().int();
const Kind = z.enum(['core', 'tests', 'docs', 'cleanup']);
const BidItem = z.object({ id: z.string(), title: z.string(), kind: Kind, steps: z.number(), outputTokens: z.number() });
const Quote = z.object({ low: amount, mid: amount, high: amount, limit: amount, plan: amount });
const Choice = z.object({ model: z.string(), name: z.string(), items: z.array(BidItem), removed: z.array(BidItem), quote: Quote });

const Rates = z.object({ input: amount, output: amount, cacheRead: amount.nullable(), cacheWrite: amount.nullable() });
const Prices = Rates.extend({ raised: z.array(Rates.partial().extend({ from: z.number() })) });

const Brief = z.object({
  summary: z.string(), stack: z.string(), installCommand: z.string().nullable(), testCommand: z.string().nullable(),
  likelyFiles: z.array(z.string()), risks: z.array(z.string()),
});

/** null means that there is no test command, or that it could not run. */
const TestRun = z.object({ passed: z.boolean(), output: z.string() }).nullable();
export type TestReport = z.output<typeof TestRun>;

const FileChange = z.object({
  path: z.string(), added: z.number(), removed: z.number(),
  /** Why this file can run code later, such as "package scripts". */
  runs: z.string().optional(),
});
export type FileChange = z.output<typeof FileChange>;

/** What was done, what was skipped and what it cost. The screen adds nothing to this. */
export const Receipt = z.object({
  items: z.array(z.object({ title: z.string(), status: z.enum(['done', 'partial', 'not_done', 'not_reported']), note: z.string().optional() })),
  notIncluded: z.array(z.string()),
  tests: z.object({ before: z.boolean().nullable(), after: z.boolean().nullable(), verdict: z.string() }),
  /** The agent's own words. */
  summary: z.string().nullable(),
  /** Why the job stopped before the agent said that it was done. */
  endedEarly: z.string().nullable(),
  steps: z.number(),
  /** Scouting and bids. Paid apart from the deal. */
  quoteCost: amount,
  workCost: amount,
  total: amount,
  limit: amount,
  left: amount,
  likely: Quote.nullable(),
  /** Calls that cost more than the meter held back. This should be 0, and is never hidden. */
  reserveMisses: z.number(),
  tools: z.record(z.string(), z.number()),
  /** Dev mode: free models, charged at the prices of the paid ones. Nobody paid this. */
  testPrices: z.boolean(),
});
export type Receipt = z.output<typeof Receipt>;

const on = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ type: z.literal(type), ...shape });

export const JobEvent = z.discriminatedUnion('type', [
  /** Always the first one. It has the name of the repo, not its path, because a recording may be published. */
  on('job', {
    job: z.string(), repo: z.string(), branch: z.string().nullable(), testPrices: z.boolean(),
    bidders: z.array(z.object({ model: z.string(), name: z.string() })),
  }),
  on('state', { state: JobState, why: z.string().optional() }),
  on('note', { text: z.string() }),
  on('brief', { brief: Brief }),
  /** With all that is needed to price it again, so haggling also works without a server. */
  on('bid', {
    model: z.string(), name: z.string(), voice: z.enum(['brisk', 'plain', 'careful'] satisfies Voice[]),
    approach: z.string(), risk: z.enum(['low', 'medium', 'high']), items: z.array(BidItem),
    low: amount, mid: amount, high: amount, limit: amount,
    prices: Prices, startBytes: z.number(), bytesPerToken: z.number(), fileBytes: z.number(), calibration: z.object({ middle: z.number(), low: z.number(), high: z.number() }),
  }),
  on('no_bid', { name: z.string(), why: z.string() }),
  /** What scouting and bids have cost so far. */
  on('quoted', { spent: amount }),
  on('offer', { model: z.string(), amount, locked: z.array(Kind) }),
  on('counter', { kind: z.enum(['full', 'less', 'other', 'none']), choice: Choice.nullable(), lowest: Choice.nullable(), line: z.string() }),
  on('deal', {
    model: z.string(), name: z.string(), items: z.array(BidItem), notIncluded: z.array(z.string()), limit: amount, quote: Quote,
  }),
  on('install', { command: z.string(), status: z.enum(['ask', 'running', 'done', 'failed', 'skipped']), output: z.string().optional() }),
  on('step', { n: z.number(), text: z.string().optional(), tool: z.string().optional(), summary: z.string() }),
  on('tool_result', { n: z.number(), ok: z.boolean(), preview: z.string() }),
  on('waiting', { seconds: z.number(), attempt: z.number(), why: z.string() }),
  on('wrap_up', { calls: z.number() }),
  on('meter', { spent: amount, reserved: amount, limit: amount }),
  /** Every change so far, not only the last one. */
  on('diff', { patch: z.string(), files: z.array(FileChange) }),
  /** The user pressed Stop. The model call that is under way may still finish, so that its real cost is known. */
  on('stopping', { now: z.boolean() }),
  on('paused', {
    reason: z.enum(['limit', 'repeat', 'busy', 'restart', 'user']), why: z.string().optional(),
    /** At the limit: what is missing for one more call. */
    short: amount.optional(),
  }),
  /** Without `after`, the agent is still working. */
  on('checked', { before: TestRun, after: TestRun.optional() }),
  on('receipt', { receipt: Receipt }),
]);
export type JobEvent = z.output<typeof JobEvent>;
export type EventOf<T extends JobEvent['type']> = Extract<JobEvent, { type: T }>;

/** An event as it is saved and sent. `seq` counts from 1 in each job. */
export type NumberedEvent = { seq: number; at: number; event: JobEvent };
