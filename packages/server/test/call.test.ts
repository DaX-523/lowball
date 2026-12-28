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
async function call(
  replies: Recorded[],
  { free = true, ...more }: Partial<CallOptions> & { free?: boolean } = {},
  /** Takes the place of the network for the first calls. */
  instead?: (n: number, init?: RequestInit) => Response | Promise<Response>,
  insteadFor = 0,
) {
  const fake = fakeOpenRouter(replies);
  const { sent } = fake;
  let n = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => (++n <= insteadFor ? instead!(n, init) : fake.fetch(input, init));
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

  it('waits when a limit on requests starts again within a minute, also for a paid model', async () => {
    for (const free of [true, false]) {
      const soon = busy(ID, { 'x-ratelimit-reset': String(Date.now() + 1_500) });
      const { result, tries, waits, took, meter } = await call([soon, good], { free });
      expect([result.kind, tries, waits]).toEqual(['reply', 2, [2]]);
      expect(took).toBeGreaterThanOrEqual(1_300);
      expect(meter.misses).toEqual([]);
    }
  });

  it('says what OpenRouter said, and does not call a limit of a paid model a free one', async () => {
    const late = busy(ID, { 'x-ratelimit-reset': String(Date.now() + 600_000) });
    const { result, tries } = await call([late, good], { free: false });
    expect(tries).toBe(1);
    expect(result).toMatchObject({ kind: 'busy', stuck: true, why: expect.stringMatching(/^A limit on requests is reached\. .* \(\[Test\] Provider returned error\)$/) });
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
    expect([gone.result.kind, gone.tries]).toEqual(['busy', 1]);
  });
});

describe('a failed call and its cost', () => {
  const error = { error: { code: 502, message: 'Provider disconnected' } };
  const partial = { index: 0, finish_reason: 'error', message: { role: 'assistant', content: 'export const a = ' } };
  const failure = (status: number, body: unknown): Recorded => ({ model: ID, status, headers: {}, body });
  const goodCost = 1_250 + 1_000;
  /** The whole hold of one failed call: 8,000 output tokens at $5 a million, and its input. */
  const HOLD = 40_000;

  it.each([
    ['HTTP 429', failure(429, { error: { code: 429, message: 'busy' } })],
    ['HTTP 502', failure(502, error)],
    ['HTTP 503', failure(503, { error: { code: 503, message: 'overloaded' } })],
    ['an error alone in an HTTP 200 answer', failure(200, error)],
    ['an error with an empty list of choices', failure(200, { ...error, choices: [] })],
  ])('is $0 when the provider returned an error and no output: %s', async (_name, reply) => {
    const { result, meter, tries } = await call([reply, good]);
    expect([result.kind, tries, meter.spent]).toEqual(['reply', 2, goodCost]);
  });

  it.each([
    ['HTTP 408', failure(408, { error: { code: 408, message: 'timed out' } })],
    ['HTTP 504', failure(504, { error: { code: 504, message: 'timed out' } })],
    ['a timeout inside an HTTP 200 answer', failure(200, { error: { code: 504, message: 'timed out' } })],
    ['an error that comes after some output', failure(200, { ...error, id: 'g', model: ID, choices: [partial] })],
    ['an answer that stops in the middle of its output, without its cost', failure(200, { id: 'g', model: ID, object: 'chat.completion', created: 1, choices: [partial] })],
    ['an answer that is cut off', failure(200, '{"id": "g", "choices": [{"index": 0, "mess')],
    ['a page from a proxy instead of an error', failure(502, '<html>Bad gateway</html>')],
  ])('keeps its full hold when nobody knows the cost: %s', async (_name, reply) => {
    const { result, meter, tries } = await call([reply, good]);
    // Two tries: the broken answer is not used, so none of its tool calls can run.
    expect([result.kind, tries]).toEqual(['reply', 2]);
    expect(meter.spent).toBeGreaterThan(HOLD);
    expect(meter.misses).toEqual([]);
  });

  it('keeps its full hold when the connection breaks, or breaks while the answer comes in', async () => {
    const broken = (n: number) => {
      if (n === 1) throw new TypeError('fetch failed');
      return new Response(new ReadableStream({
        start: (stream) => stream.enqueue(new TextEncoder().encode('{"id": "g", ')),
        pull: (stream) => stream.error(new TypeError('terminated')),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { result, meter, tries } = await call([good], {}, broken, 2);
    expect([result.kind, tries]).toEqual(['reply', 1]);
    expect(meter.spent).toBeGreaterThan(2 * HOLD);
  });

  it('keeps its full hold when the user cancels it, and makes no other call', async () => {
    const cancel = new AbortController();
    const hang = (_n: number, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      setTimeout(() => cancel.abort(), 20);
    });
    const { result, meter, tries } = await call([good], { signal: cancel.signal }, hang, 1);
    expect([result.kind, tries]).toEqual(['cancelled', 0]);
    expect(meter.spent).toBeGreaterThan(HOLD);
  });

  it('uses the real cost when the provider does say it, even if the answer failed', async () => {
    const usage = { prompt_tokens: 1_000, completion_tokens: 200, total_tokens: 1_200, cost: 0.001 };
    const stopped = failure(200, { id: 'g', model: ID, object: 'chat.completion', created: 1, choices: [partial], usage });
    const paid = answer(ID, [], { text: 'hi', cost: 0.002 });
    const { result, meter } = await call([stopped, paid], { free: false });
    expect([result.kind, meter.spent]).toEqual(['reply', 3_000]);
  });

  it.each([[401, 'did not accept the key'], [402, 'out of credit'], [404, 'No provider offers this model at the agreed price']])(
    'pauses at once on HTTP %i, costs nothing and says why', async (status, why) => {
      const { result, tries, meter } = await call([{ model: ID, status, headers: {}, body: { error: { code: status, message: 'no' } } }, good]);
      expect(result).toMatchObject({ kind: 'busy', why: expect.stringContaining(why) });
      expect([tries, meter.spent]).toEqual([1, 0]);
    });
});

describe('dev mode', () => {
  it('asks only for free providers, and charges test prices from the tokens', async () => {
    const { sent, meter } = await call([good]);
    expect(sent[0]?.provider).toEqual({ max_price: { prompt: 0, completion: 0, request: 0 } });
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
