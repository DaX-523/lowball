import type { ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CALIBRATION, ratesAt } from '@lowball/core/pricing.ts';
import { bidders, item, pricesOf, seeded } from '../../core/test/helpers.ts';
import { fixedBytes, DealMeter } from '../meter.ts';
import { toolDefinitions } from '../agent/tools.ts';
import { play } from './deals.ts';

const terra = pricesOf('openai/gpt-6.1-terra'); // Per token: 1.25 new, 0.05 repeated, 5 output, in micro-dollars.
const user = (bytes: number): ModelMessage => ({ role: 'user', content: 'x'.repeat(bytes - 28) }); // 28 bytes of JSON around it.
const usage = (inputTokens: number, outputTokens: number, cost?: number) => ({ inputTokens, outputTokens, cachedTokens: 0, cost });

describe('a cost of zero', () => {
  it('is not believed for a paid model, or the meter would never stop the job', () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000 });
    meter.reserve([user(3_000)], 8_000, false);
    meter.settle(usage(1_000, 200, 0));
    expect(meter.spent).toBe(1_000 * 1.25 + 200 * 5);
    // Without tokens there is nothing to work it out from, so the full hold counts.
    meter.reserve([user(3_000)], 8_000, false);
    const { reserved, spent } = meter;
    meter.settle(usage(0, 0, 0));
    expect(meter.spent).toBe(spent + reserved);
  });
});

describe('reserve', () => {
  it('says exactly how much is missing for one more call', () => {
    const meter = new DealMeter({ limit: 4_000, prices: terra, fixedBytes: 1_000 });
    const messages = [user(3_000)];
    expect(meter.reserve(messages, 8_000, false)).toBeNull();
    const short = meter.shortBy(messages);
    expect(short).toBe(2_000 * 1.25 + 1_000 * 5 - 4_000);
    meter.addMoney(short - 1);
    expect(meter.reserve(messages, 8_000, false)).toBeNull();
    meter.addMoney(1);
    expect(meter.reserve(messages, 8_000, false)).toBe(1_000);
    expect(meter.shortBy(messages)).toBe(0);
  });

  it('holds back one token for every 2 bytes, at the dearest input price, plus the whole allowance', () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000 });
    expect(meter.reserve([user(3_000)], 8_000, false)).toBe(8_000);
    expect(meter.reserved).toBe(2_000 * 1.25 + 8_000 * 5);
  });

  it('uses the real count after a call, and the 2-byte rule only for what is new', () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000 });
    const messages = [user(3_000)];
    meter.reserve(messages, 1_000, false);
    meter.settle(usage(900, 100, 0.001));
    expect(meter.spent).toBe(1_000);
    messages.push(user(2_000), user(600));
    meter.reserve(messages, 1_000, false);
    expect(meter.reserved).toBe((900 + 1_000 + 300) * 1.25 + 1_000 * 5);
  });

  it('counts a reply by its real tokens, because signed thinking is long but cheap', () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000 });
    const messages = [user(3_000)];
    meter.reserve(messages, 1_000, false);
    meter.settle(usage(900, 100, 0.001));
    messages.push({ role: 'assistant', content: [{ type: 'reasoning', text: '', providerOptions: { openrouter: { signature: 'x'.repeat(50_000) } } }] });
    meter.reserve(messages, 1_000, false);
    expect(meter.reserved).toBe(Math.ceil((900 + 250) * 1.25) + 1_000 * 5);
  });

  it('gives a smaller allowance when money is short, and refuses below 1,000 tokens', () => {
    const cost = 2_000 * 1.25;
    const meter = (output: number) => new DealMeter({ limit: cost + output * 5, prices: terra, fixedBytes: 1_000 });
    expect(meter(3_000).reserve([user(3_000)], 8_000, false)).toBe(3_000);
    expect(meter(1_000).reserve([user(3_000)], 8_000, false)).toBe(1_000);
    expect(meter(999).reserve([user(3_000)], 8_000, false)).toBeNull();
  });

  it('allows more after the user adds money', () => {
    const meter = new DealMeter({ limit: 100, prices: terra, fixedBytes: 1_000 });
    expect(meter.reserve([user(3_000)], 8_000, false)).toBeNull();
    meter.addMoney(100_000);
    expect(meter.limit).toBe(100_100);
    expect(meter.reserve([user(3_000)], 8_000, false)).toBe(8_000);
    expect(() => meter.addMoney(-5)).toThrow(RangeError);
  });

  it('knows the size of the rules and the tools', async () => {
    const bytes = await fixedBytes('rules', toolDefinitions);
    expect(bytes).toBeGreaterThan(2_000);
    expect(await fixedBytes('rules!', toolDefinitions)).toBe(bytes + 1);
    expect(await fixedBytes('rules', {})).toBe(5);
  });
});

describe('settle', () => {
  const started = () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000 });
    meter.reserve([user(3_000)], 8_000, false);
    return meter;
  };

  it('works out a missing cost from the tokens', () => {
    const meter = started();
    meter.settle({ inputTokens: 1_000, cachedTokens: 400, outputTokens: 200, cost: undefined });
    expect(meter.spent).toBe(400 * 0.05 + 600 * 1.25 + 200 * 5);
  });

  it('keeps the whole reservation when nobody knows the cost', () => {
    for (const unknown of [null, usage(0, 0), usage(0, 0, Number.NaN), usage(0, 0, -1)]) {
      const meter = started();
      const { reserved } = meter;
      meter.settle(unknown);
      expect([meter.spent, meter.reserved]).toEqual([reserved, 0]);
    }
  });

  it('writes down a call that cost more than was held back', () => {
    const meter = started();
    const { reserved } = meter;
    meter.settle(usage(1_000, 1_000, 0.9));
    expect(meter.misses).toEqual([{ reserved, cost: 900_000 }]);
    expect(meter.spent).toBe(900_000);
  });
});

it('never passes the limit, over 1,000 random runs with failed calls and missing costs', () => {
  const random = seeded(4);
  let refused = 0;
  let failed = 0;
  let missing = 0;
  for (let run = 0; run < 1_000; run++) {
    const { prices } = bidders[random(3)]!;
    const fixed = random(8_000);
    const meter = new DealMeter({ limit: 1 + random(400_000), prices, fixedBytes: fixed });
    const messages: ModelMessage[] = [];
    // How many tokens the provider counts so far: anything up to one for every 2 bytes, but always
    // the same number for the same text.
    let tokens = 1 + random(Math.max(1, Math.floor(fixed / 2)));
    const add = (message: ModelMessage, most = Infinity) => {
      messages.push(message);
      tokens += random(Math.min(most, Math.floor(Buffer.byteLength(JSON.stringify(message)) / 2)) + 1);
    };
    add(user(28 + random(60_000)));
    for (let step = 0; step < 60; step++) {
      const allowance = meter.reserve(messages, 1_000 + random(20_000), random(2) === 0);
      if (allowance === null) {
        refused++;
        break;
      }
      expect(meter.spent + meter.reserved).toBeLessThanOrEqual(meter.limit);
      const outcome = random(10);
      // The truth: any split between new and repeated text, and any output up to the allowance.
      const inputTokens = tokens;
      const outputTokens = random(allowance + 1);
      const cachedTokens = random(inputTokens + 1);
      const rates = ratesAt(prices, inputTokens);
      const cost = (cachedTokens * rates.repeated + (inputTokens - cachedTokens) * rates.fresh + outputTokens * rates.output) / 1e12;
      if (outcome === 3) {
        // Refused before any model did work, for example by a busy provider.
        const before = meter.spent;
        meter.settle('refused');
        expect([meter.spent, meter.reserved]).toEqual([before, 0]);
      } else if (outcome === 0) {
        failed++;
        meter.settle(null);
      } else if (outcome <= 2) {
        missing++;
        meter.settle({ inputTokens: outcome === 1 ? 0 : inputTokens, cachedTokens, outputTokens, cost: undefined });
      } else {
        meter.settle({ inputTokens, cachedTokens, outputTokens, cost });
      }
      expect(meter.spent).toBeLessThanOrEqual(meter.limit);
      expect(meter.misses).toEqual([]);
      if (outcome > 0 && outcome !== 3) {
        add({ role: 'assistant', content: 'x'.repeat(random(outputTokens * 8 + 1)) }, outputTokens);
        add(user(28 + random(30_000)));
      }
    }
  }
  // Make sure the runs really covered the hard cases.
  expect(refused).toBeGreaterThan(500);
  expect(failed).toBeGreaterThan(200);
  expect(missing).toBeGreaterThan(400);
});

describe.each(bidders)('deals of 2 to 25 steps on $name', ({ prices }) => {
  // A narrow range, and jobs that cost a quarter or twice of what the plan says.
  const learned = [{ middle: 1, low: 0.9, high: 1.1 }, { middle: 0.25, low: 0.8, high: 1.2 }, { middle: 2, low: 0.7, high: 1.8 }];
  const deals = [DEFAULT_CALIBRATION, ...learned].flatMap((calibration) =>
    // A small repo, a big one, and first messages that are far longer than ours can be.
    [[12_000, 2_000], [24_000, 40_000], [60_000, 0], [120_000, 200_000]].flatMap(([startBytes, fileBytes]) =>
      [100, 2_000, 18_000].flatMap((output) =>
        Array.from({ length: 24 }, (_, index) => ({ prices, calibration, startBytes: startBytes!, fileBytes: fileBytes!, items: [item('core', index + 2, output)] })))));
  const label = (deal: (typeof deals)[number]) =>
    `${deal.items[0]!.steps} steps, ${deal.startBytes} bytes, ${deal.items[0]!.outputTokens} output, middle ${deal.calibration.middle}, high ${deal.calibration.high}`;

  const perStep = (deal: (typeof deals)[number]) => deal.items[0]!.outputTokens / deal.items[0]!.steps;

  it('do not pause when the quote is exact', () => {
    for (const deal of deals) {
      const { paused, cut } = play(deal);
      expect(paused, label(deal)).toBeNull();
      // Every reply gets the room it was planned to need. The limit only promises 1,000 tokens for
      // the last one, so a deal that writes far more than this in 2 or 3 steps can fall short.
      if (perStep(deal) <= 3_000) expect(cut, label(deal)).toBe(0);
    }
  });

  it('do not pause when each call costs 25% more', () => {
    for (const deal of deals) {
      const { paused, cut } = play({ ...deal, cost: 1.25 });
      expect(paused, label(deal)).toBeNull();
      if (perStep(deal) <= 800) expect(cut, label(deal)).toBe(0);
      // The same, but because the text is 25% longer than planned. What is held back grows with the text,
      // so this cannot hold when the plan was corrected far down.
      if (deal.calibration.middle >= 1) expect(play({ ...deal, cost: 1.25, growth: 1.25 }), label(deal)).toMatchObject({ paused: null });
    }
  });

  it('get the wrap-up message before every pause', () => {
    for (const deal of deals) {
      for (const [cost, growth] of [[1, 1], [2, 1], [4, 1], [1, 4], [2, 12]] as const) {
        const { paused, messageBefore, meter } = play({ ...deal, cost, growth, calls: 400 });
        expect(paused, label(deal)).not.toBeNull();
        expect(messageBefore, `${label(deal)}, cost x${cost}, growth x${growth}`).not.toBeNull();
        expect(messageBefore!).toBeLessThan(paused!);
        expect(meter.spent).toBeLessThanOrEqual(meter.limit);
      }
    }
  });
});
