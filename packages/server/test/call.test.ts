import { describe, expect, it } from 'vitest';
import { pricesOf } from '../../core/test/helpers.ts';
import { callModel, type CallOptions } from '../agent/call.ts';
import { toolDefinitions } from '../agent/tools.ts';
import { DealMeter } from '../meter.ts';
import { openModel } from '../models.ts';
import type { Recorded } from '../openrouter.ts';
import { answer, busy, fakeOpenRouter, recording } from './replay.ts';

const ID = 'recursive/flint-v1.1:free';
const terra = pricesOf('openai/gpt-6.1-terra');
const good = answer(ID, [['read_file', { path: 'a.js' }]], { in: 1_000, out: 200 });
const inside = (code: number): Recorded => ({ model: ID, status: 200, headers: {}, body: { error: { code, message: 'Provider disconnected' } } });

/** One call through the real provider package and the real meter. Only the network is fake. */
async function call(replies: Recorded[], { free = true, ...more }: Partial<CallOptions> & { free?: boolean } = {}) {
  const { fetch, sent } = fakeOpenRouter(replies);
  const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 4_000, testPrices: free });
  const waits: number[] = [];
  const started = Date.now();
  const result = await callModel(
    {
      ...openModel({ model: ID, prices: terra, free }, { apiKey: 'test-key', fetch }),
      instructions: 'rules', tools: toolDefinitions, meter, retryDelayMs: 0,
      onWait: ({ seconds }) => waits.push(seconds), ...more,
    },
    [{ role: 'user', content: 'the job' }],
  );
  return { result, meter, waits, tries: sent.length, sent, took: Date.now() - started };
}

describe('a busy provider', () => {
  it('waits as long as Retry-After says, and then goes on', async () => {
    const { result, waits, tries, took } = await call([busy(ID, { 'retry-after': '1' }), good]);
    expect(result.kind).toBe('reply');
    expect([tries, waits]).toEqual([2, [1]]);
    expect(took).toBeGreaterThanOrEqual(990);
  });

  it('never tries more than 3 times, and a refused call costs nothing', async () => {
    const { result, tries, meter } = await call([busy(ID), busy(ID), busy(ID), good]);
    expect(result).toMatchObject({ kind: 'busy', why: expect.stringContaining('too busy') });
    expect(tries).toBe(3);
    expect([meter.spent, meter.reserved]).toEqual([0, 0]);
  });

  it('does not sit still when the wait is long', async () => {
    const { result, tries } = await call([busy(ID, { 'retry-after': '3600' }), good]);
    expect([result.kind, tries]).toEqual(['busy', 1]);
  });

  it('does not waste more requests once the free limit of the day is reached', async () => {
    const reset = Date.now() + 5 * 60 * 60_000;
    const { result, tries } = await call([busy(ID, { 'x-ratelimit-reset': String(reset) }), good]);
    expect(tries).toBe(1);
    expect(result).toMatchObject({ kind: 'busy', why: expect.stringMatching(/^Your limit for free requests is reached. It starts again at \d{4}-/) });
  });

  it('replays the real refusal that OpenRouter sends when the free requests of the day are gone', async () => {
    const [refusal] = recording('daily-limit');
    const { result, tries } = await call([{ ...refusal!, model: ID, headers: { 'x-ratelimit-reset': String(Date.now() + 3_600_000) } }, good]);
    expect(refusal!.headers).toHaveProperty('x-ratelimit-reset');
    expect(refusal!.headers).not.toHaveProperty('retry-after');
    expect([result.kind, tries]).toEqual(['busy', 1]);
  });

  it('reads an error that hides inside a normal HTTP 200 answer', async () => {
    const back = await call([inside(429), good]);
    expect([back.result.kind, back.tries]).toEqual(['reply', 2]);
    const gone = await call([inside(404), good]);
    expect([gone.result.kind, gone.tries]).toEqual(['failed', 1]);
  });
});

describe('a failed call and its cost', () => {
  it('counts in full when a model may have done work', async () => {
    const { result, meter } = await call([{ model: ID, status: 502, headers: {}, body: { error: { code: 502, message: 'bad gateway' } } }, good]);
    expect(result.kind).toBe('reply');
    // The whole hold-back of the failed call: 8,000 output tokens at $5 a million, and its input.
    expect(meter.spent).toBeGreaterThan(40_000);
  });

  it.each([[401, 'did not accept the key'], [402, 'out of credit'], [404, 'No provider offers this model at the agreed price']])(
    'fails at once on HTTP %i and says why', async (status, why) => {
      const { result, tries, meter } = await call([{ model: ID, status, headers: {}, body: { error: { code: status, message: 'no' } } }, good]);
      expect(result).toMatchObject({ kind: 'failed', why: expect.stringContaining(why) });
      expect([tries, meter.spent]).toEqual([1, 0]);
    });
});

describe('dev mode', () => {
  it('asks only for free providers, and charges test prices from the tokens', async () => {
    const { sent, meter } = await call([good]);
    expect(sent[0]?.provider).toEqual({ max_price: { prompt: 0, completion: 0 } });
    // 1,000 tokens in at $1.25 (Terra's cache-write price) and 200 out at $5, per million.
    expect(meter.spent).toBe(1_250 + 1_000);
  });

  it('counts what was already sent in the last call as cached, like the quote does', () => {
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 4_000, testPrices: true });
    const usage = (inputTokens: number) => ({ inputTokens, cachedTokens: 0, outputTokens: 0, cost: 0 });
    meter.reserve([{ role: 'user', content: 'x' }], 1_000, false);
    meter.settle(usage(1_000));
    const first = meter.spent;
    meter.reserve([{ role: 'user', content: 'x' }], 1_000, false);
    meter.settle(usage(3_000));
    expect(meter.spent - first).toBe(1_000 * (terra.cacheRead! / 1e6) + 2_000 * 1.25);
  });

  it('stops when a free model charges real money', async () => {
    const { result } = await call([answer(ID, [], { text: 'hi', cost: 0.002 })]);
    expect(result).toMatchObject({ kind: 'failed', why: expect.stringContaining('should be free, but OpenRouter charged $0.002') });
  });

  it('uses the real cost outside dev mode', async () => {
    const { meter } = await call([answer(ID, [], { text: 'hi', cost: 0.002 })], { free: false });
    expect(meter.spent).toBe(2_000);
  });
});
