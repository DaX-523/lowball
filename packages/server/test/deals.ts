import type { ModelMessage } from 'ai';
import { LIKELY_BYTES, plannedReply, price, planCalls, type BidItem, type Calibration, type ModelPrices } from '@lowball/core/pricing.ts';
import { wrapUpIfLow } from '../agent/wrapup.ts';
import { DealMeter } from '../meter.ts';

export type Play = {
  prices: ModelPrices;
  items: BidItem[];
  startBytes: number;
  fileBytes?: number;
  calibration: Calibration;
  /** How much dearer each call is than the corrected plan. */
  cost?: number;
  /** How much bigger the text added in each step is than planned. */
  growth?: number;
  /** How many calls the job needs. Default: as many as planned. */
  calls?: number;
};

const FIXED = 6_000;

/** A message of exactly this many bytes, which is how the meter measures it. */
function sized(bytes: number, build: (fill: string) => ModelMessage): ModelMessage {
  return build('x'.repeat(Math.max(0, bytes - Buffer.byteLength(JSON.stringify(build(''))))));
}

/** Plays a deal call by call, the way the loop does, with a provider that behaves as the plan says. */
export function play({ prices, items, startBytes, fileBytes = 0, calibration, cost = 1, growth = 1, calls }: Play) {
  const model = { prices, startBytes, fileBytes };
  const quote = price(items, model, calibration);
  const plan = planCalls(items, model);
  const needed = calls ?? plan.length;
  /** What the plan says that each step adds. */
  const step = plan[1]!.contextTokens - plan[0]!.contextTokens;
  const meter = new DealMeter({ limit: quote.limit, prices, fixedBytes: FIXED, replyTokens: plannedReply(items) });
  const messages: ModelMessage[] = [sized(startBytes - FIXED, (content) => ({ role: 'user', content }))];
  // If jobs cost less than the plan says, it is because the agent writes less.
  const { middle } = calibration;
  let messageBefore: number | null = null;
  let cut = 0;

  for (let n = 1; n <= needed; n++) {
    const last = plan.at(-1)!;
    const beyond = Math.max(0, n - plan.length);
    const call = plan[n - 1] ?? { ...last, contextTokens: last.contextTokens + beyond * step };
    if (messageBefore === null && wrapUpIfLow(meter, messages, 'Finish the agreed items, core first, and start nothing else. Run the tests, then call finish.')) messageBefore = n;
    const allowance = meter.reserve(messages, 24_000, messageBefore === null);
    if (allowance === null) return { quote, meter, paused: n, messageBefore, cut, planned: plan.length };
    const outputTokens = Math.ceil(call.outputTokens * Math.min(1, middle));
    if (allowance < outputTokens) cut++;
    meter.settle({
      inputTokens: Math.round(call.contextTokens + (growth - 1) * (n - 1) * step),
      cachedTokens: 0,
      outputTokens,
      // Never more than was held back: a real call cannot be, short of a wrong token count.
      cost: Math.min((call.cost * middle * cost) / 1e12, meter.reserved / 1e6 || Infinity),
    });
    const id = `c${n}`;
    const reply: ModelMessage = { role: 'assistant', content: [{ type: 'tool-call', toolCallId: id, toolName: 'read_file', input: { path: 'a.js' } }] };
    const rest = step * LIKELY_BYTES * growth - Buffer.byteLength(JSON.stringify(reply));
    messages.push(reply, sized(rest, (value) => ({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: id, toolName: 'read_file', output: { type: 'text', value } }],
    })));
  }
  return { quote, meter, paused: null, messageBefore, cut, planned: plan.length };
}
