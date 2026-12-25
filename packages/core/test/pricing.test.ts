import { describe, expect, it } from 'vitest';
import { picosToMicros, scaleUp } from '../money.ts';
import { calibrate, DEFAULT_CALIBRATION, planCalls, price, ratesAt, readPrices, type Calibration } from '../pricing.ts';
import { bidders, item, pricesOf, seeded } from './helpers.ts';

const terra = pricesOf('openai/gpt-6.1-terra');

describe('prices from OpenRouter', () => {
  it('uses the cache-write price for new text, where a model has one', () => {
    expect(ratesAt(terra, 1_000)).toEqual({ fresh: 1_250_000, repeated: 50_000, output: 5_000_000, dearestInput: 1_250_000 });
    expect(ratesAt(pricesOf('deepseek/deepseek-v4.1-flash-1214'), 1_000)).toEqual({
      fresh: 20_000, repeated: 18_000, output: 100_000, dearestInput: 20_000,
    });
  });

  it('raises the price for long prompts', () => {
    const haiku = pricesOf('anthropic/claude-haiku-5.5');
    expect(ratesAt(haiku, 99_999).dearestInput).toBe(125_000);
    expect(ratesAt(haiku, 100_000).dearestInput).toBe(625_000);
    expect(ratesAt(haiku, 100_000).output).toBe(2_500_000);
  });

  it('takes the dearest price when it depends on the time of day', () => {
    const prices = readPrices({
      supported_parameters: ['tools'],
      pricing: { prompt: '0.000001', completion: '0.000002', overrides: [{ utc_start: 8, utc_end: 16, prompt: '0.000003' }] },
    })!;
    expect(ratesAt(prices, 1)).toMatchObject({ fresh: 3_000_000, output: 2_000_000 });
  });

  it('lets no model bid without a price or without tools', () => {
    const pricing = { prompt: '0.000001', completion: '0.000002' };
    expect(readPrices({ supported_parameters: ['tools'], pricing })).not.toBeNull();
    expect(readPrices({ supported_parameters: ['temperature'], pricing })).toBeNull();
    expect(readPrices({ supported_parameters: ['tools'], pricing: { prompt: '-1', completion: '-1' } })).toBeNull();
    expect(readPrices({ supported_parameters: ['tools'] })).toBeNull();
  });
});

describe('a quote', () => {
  it('matches a sum done by hand', () => {
    // 2 steps, 2 * 250 + 600 / 4 = 650 output tokens. The start is 8,000 bytes: 2,000 tokens likely, 4,000 at worst.
    const model = { prices: terra, startBytes: 8_000 };
    const calls = planCalls([item('core', 2, 600)], model);
    // Call 1: 2,000 new tokens at 1.25, 325 output at 5. Held: 4,000 + 3,000 input at 1.25, 1,000 output at 5.
    // Call 2: 2,000 seen at 0.05, 500 new at 1.25, 325 output at 5. Held: 2,000 + 3,000 input, 1,000 output.
    expect(calls.map((call) => call.cost / 1e6)).toEqual([4_125, 2_350]);
    expect(calls.map((call) => call.holdBack / 1e6)).toEqual([13_750, 11_250]);
    expect(price([item('core', 2, 600)], model)).toEqual({
      low: 4_533, // 6,475 * 0.7, rounded up
      mid: 6_475,
      high: 10_360, // 6,475 * 1.6
      limit: 17_850, // 4,125 * 1.6 + 11,250
      plan: 6_475,
    });
  });

  it('uses real sizes where they are known', () => {
    // This model counts 5 bytes for a token, so 8,000 bytes are 1,600 tokens. The files are 20,000 bytes, so 4,000 tokens.
    const model = { prices: terra, startBytes: 8_000, bytesPerToken: 5, fileBytes: 20_000 };
    const calls = planCalls([item('core', 2, 600)], model);
    // Each step adds 500 + 10% of the files, and writes 250 + 5% of the files and its part of the bid.
    expect(calls.map((call) => call.contextTokens)).toEqual([1_600, 2_500]);
    expect(calls.map((call) => call.outputTokens)).toEqual([525, 525]);
    // The worst case does not believe any count: it stays at 2 bytes for a token.
    expect(calls[0]!.holdBack / 1e6).toBe(13_750);
    // More to read costs more, but only up to a point.
    const at = (fileBytes: number) => price([item('core', 8, 600)], { ...model, fileBytes }).mid;
    expect(at(0)).toBeLessThan(at(20_000));
    expect(at(60_000)).toBe(at(6_000_000));
  });

  it('corrects the middle first, and then applies the range and the limit to the corrected number', () => {
    const model = { prices: terra, startBytes: 8_000 };
    const items = [item('core', 2, 600)];
    // The same deal as above, for a model whose jobs cost 40% of the plan.
    expect(price(items, model, { middle: 0.4, low: 0.8, high: 1.2 })).toEqual({
      low: 2_072, // 2,590 * 0.8
      mid: 2_590, // 6,475 * 0.4
      high: 3_108, // 2,590 * 1.2
      limit: 13_750, // What is held back for the first call, and that is never corrected. The second needs 4,125 * 0.4 * 1.5 + 11,250
      plan: 6_475,
    });
    // Recordings from before this was learned have no middle.
    expect(price(items, model, { low: 0.7, high: 1.6 } as Calibration)).toEqual(price(items, model));
  });

  it('keeps the limit multiplier at 1.5 or more, while the likely range uses the learned values', () => {
    const model = { prices: terra, startBytes: 24_000 };
    const items = [item('core', 8, 2_000)];
    const learned = price(items, model, { middle: 1, low: 0.9, high: 1.1 });
    const floor = price(items, model, { middle: 1, low: 0.9, high: 1.5 });
    expect(learned.high).toBe(scaleUp(learned.mid, 1.1));
    expect(learned.limit).toBe(floor.limit);
    expect(price(items, model, { middle: 1, low: 0.9, high: 2 }).limit).toBeGreaterThan(floor.limit);
  });

  it('holds these rules for 3,000 random bids', () => {
    const random = seeded(2);
    for (let run = 0; run < 3_000; run++) {
      const { prices } = bidders[random(3)]!;
      const model = { prices, startBytes: 2_000 + random(200_000), fileBytes: random(100_000), bytesPerToken: 2 + random(300) / 100 };
      const calibration = { middle: 0.2 + random(200) / 100, low: 0.5 + random(50) / 100, high: 1 + random(150) / 100 };
      const items = [item('core', 1 + random(12), 50 + random(20_000))];
      const quote = price(items, model, calibration);
      for (const amount of Object.values(quote)) expect(Number.isSafeInteger(amount)).toBe(true);
      expect(quote.low).toBeLessThanOrEqual(quote.mid);
      expect(quote.mid).toBeLessThanOrEqual(quote.high);
      // The limit is never below high.
      expect(quote.high).toBeLessThanOrEqual(quote.limit);
      // The same work on the same model always has the same price.
      expect(price(structuredClone(items), model, calibration)).toEqual(quote);
      // More work never costs less, so removing an item can only lower the price.
      const more = price([...items, item('docs', 1 + random(5), 50 + random(3_000))], model, calibration);
      for (const key of ['low', 'mid', 'high', 'plan'] as const) expect(more[key]).toBeGreaterThan(quote[key]);
      // For small work after a long first message, the limit can be what the first call holds back. More work is then not dearer.
      expect(more.limit).toBeGreaterThanOrEqual(quote.limit);
    }
  });

  it('shares out the output without losing a token', () => {
    const calls = planCalls([item('core', 7, 1_000), item('tests', 4, 333)], { prices: terra, startBytes: 1 });
    expect(calls.length).toBe(11);
    expect(calls.reduce((sum, call) => sum + call.outputTokens, 0)).toBe(Math.ceil(1_333 / 4) + 11 * 250);
    expect(picosToMicros(calls[0]!.cost)).toBeGreaterThan(0);
  });
});

describe('calibration', () => {
  it('waits for 5 jobs, then learns the middle, and the 20th and 80th percentile around it', () => {
    expect(calibrate([1, 1, 1, 1])).toEqual(DEFAULT_CALIBRATION);
    expect(calibrate([1.4, 0.8, 1.0, 0.6, 1.2, 1.6])).toEqual({ middle: 1.1, low: 0.8 / 1.1, high: 1.4 / 1.1 });
    const { middle, low, high } = calibrate([6, 2, 3, 4, 5, 1, 8]);
    expect(middle).toBe(4);
    expect([low, high].map((ratio) => ratio.toFixed(3))).toEqual(['0.550', '1.450']);
  });

  it('brings a wrong plan back to the real cost', () => {
    const items = [item('core', 8, 2_000)];
    const model = { prices: terra, startBytes: 24_000 };
    const { plan } = price(items, model);
    const costs = [0.22, 0.2, 0.25, 0.3, 0.24, 0.27].map((ratio) => plan * ratio);
    const quote = price(items, model, calibrate(costs.map((cost) => cost / plan)));
    expect(quote.plan).toBe(plan);
    expect(Math.abs(quote.mid / plan - 0.245)).toBeLessThan(0.001);
    // Four of these six are between the 20th and the 80th percentile. Ratios have three decimals, so the edges are not exact.
    expect(costs.filter((cost) => cost >= quote.low * 0.99 && cost <= quote.high * 1.01).length).toBe(4);
    // The limit comes down with it.
    expect(quote.limit).toBeLessThan(price(items, model).limit / 2);
  });
});
