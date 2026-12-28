import { z } from 'zod';
import type { PricedBid } from '@lowball/core/haggle.ts';
import type { Micros } from '@lowball/core/money.ts';
import { picosToMicros } from '@lowball/core/money.ts';
import { holdBack, LIKELY_BYTES, type BidItem, type Calibration } from '@lowball/core/pricing.ts';
import { MAX_STEPS, runLoop, type LoopEvent } from './agent/loop.ts';
import { buildInstructions, DATA_RULE, describeBrief } from './agent/prompt.ts';
import { toolsFor } from './agent/tools.ts';
import { DealMeter, fixedBytes, jsonBytes } from './meter.ts';
import { openModel, type Bidder, type Connection } from './models.ts';
import { answerTool, asList, isRecord, line, type Brief } from './scout.ts';

/** The most that scouting and bidding may cost together. The deal does not pay for this part. */
export const QUOTE_LIMIT: Micros = 50_000;
/** The loop stops at 60 steps. This leaves room for a job that needs 25% more than its quote. */
export const MAX_BID_STEPS = Math.floor(MAX_STEPS / 1.25);
const MAX_OUTPUT = 4_000;
/** One bid, planned: about this much input at worst, and room for this long an answer. */
const PLANNED_INPUT = 4_000;
const PLANNED_OUTPUT = 1_500;

/** What a bidder sends. There is nothing about money in it, and anything extra is dropped. */
export const Bid = z.object({
  // Asked for one or two sentences. Some models write more, and half a sentence helps nobody.
  approach: line(400).describe('How you would do it, in one or two sentences'),
  risk: z.enum(['low', 'medium', 'high']),
  items: z.array(z.object({
    id: line(40).pipe(z.string().min(1)).describe('A short name, such as "fix-rounding"'),
    title: line(80).pipe(z.string().min(1)).describe('Starts with a verb, such as "Fix the rounding in totals"'),
    kind: z.enum(['core', 'tests', 'docs', 'cleanup']),
    steps: z.number().int().min(1).max(30).describe('How many replies it takes. One reply can hold several tool calls'),
    outputTokens: z.number().int().min(50).max(20_000).describe('Tokens of code or text you will write for it'),
  })).min(1).max(6).describe('Exactly one item is core'),
}).superRefine(({ items }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['items'], message });
  const core = items.filter((item) => item.kind === 'core').length;
  if (core !== 1) fail(`Exactly one item must be core. You sent ${core}`);
  if (new Set(items.map((item) => item.id)).size < items.length) fail('Every item needs its own id');
  const steps = items.reduce((sum, item) => sum + item.steps, 0);
  if (steps > MAX_BID_STEPS) fail(`All items together can take ${MAX_BID_STEPS} steps at most. You sent ${steps}`);
});
export type Bid = z.output<typeof Bid>;

/** Numbers and lists that came as text are fine. Everything else has to fit. */
export function readBid(input: unknown) {
  if (!isRecord(input)) return Bid.safeParse(input);
  const number = (value: unknown) => (typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value);
  const items = asList(input.items);
  return Bid.safeParse({
    ...input,
    items: Array.isArray(items)
      ? items.map((item) => (isRecord(item) ? { ...item, steps: number(item.steps), outputTokens: number(item.outputTokens) } : item))
      : items,
  });
}

const EXAMPLE = {
  approach: 'Round once, on the total, and keep line amounts exact.',
  risk: 'low',
  items: [
    { id: 'fix-rounding', title: 'Fix the rounding in totals', kind: 'core', steps: 6, outputTokens: 400 },
    { id: 'rounding-tests', title: 'Add tests for totals with many lines', kind: 'tests', steps: 3, outputTokens: 700 },
    { id: 'rounding-docs', title: 'Explain the rounding rule in the README', kind: 'docs', steps: 1, outputTokens: 200 },
  ],
};

const tools = { submit_bid: answerTool('Send your bid. Call this exactly once.', Bid, EXAMPLE) };

const INSTRUCTIONS = `You are bidding on a coding job. You do not do the work now. Say what you would do, split into items, with submit_bid.

- Exactly one item is core: the job itself, as small as it can be while still doing what was asked.
- Add one to three other items that would really help: tests, docs or cleanup close to this job. The user can drop any of them to pay less, so core must work without them.
- steps: how many replies you will need. Reading the code, running the tests and finishing are part of core, so core is rarely under 4.
- outputTokens: only the code and text you will write, not your thinking.
- Be honest. If you guess too low, the job stops before it is done.
- Never write a price or an amount of money. Our code sets the price.

${DATA_RULE}`;

export type BidResult = {
  bids: Array<PricedBid & { approach: string; risk: Bid['risk'] }>;
  /** `busy`: the model could not answer at all, so asking again can help. */
  failed: Array<{ model: string; name: string; why: string; busy: boolean; stuck: boolean }>;
  spent: Micros;
};

/** What to keep for one bid from each bidder. The scout may use the rest of the 5 cents. */
export const plannedBidCost = (bidders: Bidder[]): Micros =>
  bidders.reduce((sum, { prices }) => sum + picosToMicros(holdBack(prices, PLANNED_INPUT, PLANNED_OUTPUT)), 0);

/** Asks all bidders at the same time. One that fails is left out, and the others go on. */
export async function collectBids(options: {
  job: string;
  brief: Brief;
  /** The first message the agent would get, because its size is part of the price. */
  task: string;
  /** The size of all likely files, because the agent will read in them. */
  fileBytes: number;
  testCommand: string | null;
  bidders: Bidder[];
  calibrationFor: (model: string) => Calibration;
  connection: Connection;
  limit: Micros;
  retryDelayMs?: number | undefined;
  signal?: AbortSignal | undefined;
  onEvent?: (bidder: Bidder, event: LoopEvent) => void;
  /** What all bids have cost so far, with the holds of calls that are under way. */
  onSpend?: (spent: Micros) => void;
}): Promise<BidResult> {
  const { bidders, job, brief, signal, retryDelayMs } = options;
  const fixed = await fixedBytes(INSTRUCTIONS, tools);
  // The parts add up to the limit, so together the bidders cannot cross it either.
  const total = plannedBidCost(bidders);
  const shareOf = (bidder: Bidder) => Math.floor((options.limit * plannedBidCost([bidder])) / total);

  const meters: DealMeter[] = [];
  const answers = await Promise.all(bidders.map(async (bidder) => {
    let bytesPerToken: number | undefined;
    const open = openModel(bidder, options.connection);
    const meter = new DealMeter({ limit: shareOf(bidder), prices: bidder.prices, fixedBytes: fixed, testPrices: bidder.free, wallet: open.wallet });
    meters.push(meter);
    meter.onChange = () => options.onSpend?.(meters.reduce((sum, { spent, reserved }) => sum + spent + reserved, 0));
    const { end } = await runLoop<Bid>({
      ...open,
      instructions: INSTRUCTIONS,
      task: `# The job\n${job}\n\n${describeBrief(brief)}`,
      tools,
      meter,
      maxSteps: 3,
      maxOutputTokens: MAX_OUTPUT,
      words: { idle: 'Send your bid with submit_bid now.', wrapUp: null },
      runTool: async (_name, input) => {
        const bid = readBid(input);
        return bid.success
          ? { ok: true, output: 'Thank you.', finish: bid.data }
          : { ok: false, output: `${z.prettifyError(bid.error)}\nCall submit_bid again. Example: ${JSON.stringify(EXAMPLE)}` };
      },
      signal,
      onEvent: (event) => {
        // The bidder will do the work, so its own count is the right one for the price of the work.
        if (event.type === 'usage' && event.usage.inputTokens > 0) bytesPerToken ??= event.bytes / event.usage.inputTokens;
        options.onEvent?.(bidder, event);
      },
      ...(retryDelayMs !== undefined && { retryDelayMs }),
    });
    return { bidder, end, spent: meter.spent, bytesPerToken: bytesPerToken ?? LIKELY_BYTES };
  }));

  const result: BidResult = { bids: [], failed: [], spent: answers.reduce((sum, answer) => sum + answer.spent, 0) };
  for (const { bidder, end, bytesPerToken } of answers) {
    if (end.status !== 'finished') {
      const why =
        end.status === 'failed' ? end.error
        : end.status === 'paused' && end.reason === 'busy' ? end.why
        : end.status === 'paused' ? 'It used up its part of the money for bids.'
        : 'It did not send a bid that we can use.';
      const busy = end.status === 'paused' && end.reason === 'busy';
      result.failed.push({ model: bidder.model, name: bidder.name, why, busy, stuck: busy && end.stuck === true });
      continue;
    }
    const { items, approach, risk } = end.report;
    result.bids.push({
      model: bidder.model,
      name: bidder.name,
      voice: bidder.voice,
      prices: bidder.prices,
      calibration: options.calibrationFor(bidder.model),
      startBytes: await startBytes(items, options.task, options.testCommand),
      bytesPerToken,
      fileBytes: options.fileBytes,
      items,
      approach,
      risk,
    });
  }
  return result;
}

/**
 * The size of the agent's first prompt. Every scope of a bid uses the same size, with all items
 * both agreed and left out, so it is never too small and a price can only drop when work is removed.
 */
async function startBytes(items: BidItem[], task: string, testCommand: string | null): Promise<number> {
  const notIncluded = items.filter((item) => item.kind !== 'core').map((item) => item.title);
  const fixed = await fixedBytes(buildInstructions({ items, notIncluded, testCommand }), toolsFor(items));
  return fixed + jsonBytes({ role: 'user', content: task });
}
