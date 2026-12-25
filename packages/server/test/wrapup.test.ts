import { APICallError, type ModelMessage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { ratesAt } from '@lowball/core/pricing.ts';
import { bidders, pricesOf, seeded } from '../../core/test/helpers.ts';
import { runLoop, type LoopEvent } from '../agent/loop.ts';
import { toolDefinitions, type FinishReport } from '../agent/tools.ts';
import { shortenResult } from '../agent/wrapup.ts';
import { DealMeter, fixedBytes } from '../meter.ts';
import { call, finish, reply } from './helpers.ts';

const terra = pricesOf('openai/gpt-6.1-terra');
const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `${from + index}\tline number ${from + index}\n`).join('');

describe('a shortened result', () => {
  it('fits, says it was cut, and says how to read the rest', () => {
    const file = `${numbered(41, 440)}[Lines 41 to 440 of 900]`;
    const cut = shortenResult('read_file', { path: 'a.js', start: 41 }, file, 1_000);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(1_000);
    const shown = cut.split('\n').slice(0, -1);
    const last = 40 + shown.length;
    expect(shown.join('\n') + '\n').toBe(numbered(41, last));
    expect(cut).toContain(`[Cut here, because money is low. To read the rest, call read_file with start ${last + 1}.]`);
  });

  it('starts again at the same line when not even one line fits', () => {
    const cut = shortenResult('read_file', { start: 7 }, `7\t${'x'.repeat(5_000)}\n8\ty\n`, 300);
    expect(cut).toBe('[Cut here, because money is low. To read the rest, call read_file with start 7.]');
  });

  it('keeps the exit code and the end of a command, where the errors are', () => {
    const cut = shortenResult('run_command', {}, `Exit code 1.\n${'noise\n'.repeat(3_000)}FAILED: the login test`, 900);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(900);
    expect(cut.startsWith('Exit code 1.\n')).toBe(true);
    expect(cut.endsWith('FAILED: the login test')).toBe(true);
    expect(cut).toContain('run the command again');
  });

  it('gives fitting advice for the other tools, and never splits a character', () => {
    expect(shortenResult('search', {}, 'a.js:1:é\n'.repeat(500), 700)).toMatch(/^(a\.js:1:é\n)+\[Cut here.*narrower pattern.*\]$/);
    expect(shortenResult('list_files', {}, 'src/a.js\n'.repeat(500), 700)).toContain('list a smaller folder');
    expect(shortenResult('run_command', {}, `Exit code 0.\n${'é'.repeat(4_000)}`, 701)).not.toContain('\ufffd');
    expect(shortenResult('search', {}, 'short', 10)).toBe('short');
  });
});

/** The loop with the real meter, and a provider that counts one token for every 4 bytes. */
async function job(options: {
  limit: number;
  result: (n: number) => string;
  output?: (n: number, allowance: number) => number;
  fail?: (n: number) => boolean;
  callsPerStep?: number;
  prices?: typeof terra;
  tokenBytes?: number;
}) {
  const { limit, result, output = () => 200, fail = () => false, callsPerStep = 1, prices = terra, tokenBytes = 4 } = options;
  const instructions = 'rules '.repeat(200);
  const meter = new DealMeter({ limit, prices, fixedBytes: await fixedBytes(instructions, toolDefinitions) });
  const events: LoopEvent[] = [];
  let calls = 0;
  let seen = 0;
  let done = false;
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt, maxOutputTokens }) => {
      const n = ++calls;
      if (fail(n)) throw new APICallError({ message: 'busy', url: 'x', requestBodyValues: {}, statusCode: 502, isRetryable: true });
      const inputTokens = Math.ceil((JSON.stringify(prompt).length + 3_000) / tokenBytes);
      const outputTokens = output(n, maxOutputTokens!);
      const rates = ratesAt(prices, inputTokens);
      const repeated = Math.min(seen, inputTokens);
      seen = inputTokens;
      const cost = (repeated * rates.repeated + (inputTokens - repeated) * rates.fresh + outputTokens * rates.output) / 1e12;
      const content = done ? [finish()] : Array.from({ length: callsPerStep }, (_, i) => call('read_file', { path: `${n}-${i}.js` }));
      const answer = reply(content, inputTokens, cost);
      answer.usage.outputTokens = { total: outputTokens, text: outputTokens, reasoning: undefined };
      return answer;
    },
  });
  let results = 0;
  const run = (resume?: { messages: ModelMessage[]; steps: number }) =>
    runLoop({
      model, instructions, task: 'the job', tools: toolDefinitions, meter, retryDelayMs: 0,
      onEvent: (event) => events.push(event), ...(resume && { resume }),
      runTool: async (name, input) =>
        name === 'finish' ? { ok: true, output: '', finish: input as FinishReport } : { ok: true, output: result(++results) },
    });
  return { run, meter, model, events, finishNext: () => { done = true; } };
}

const wrapUps = (messages: ModelMessage[]) =>
  messages.flatMap((message, index) =>
    message.role === 'user' && typeof message.content === 'string' && message.content.includes('running out') ? [index] : []);

describe('the wrap-up message in the loop', () => {
  it('says what to do and how many replies are left, and comes before the pause', async () => {
    const { run, model, meter } = await job({ limit: 60_000, result: () => 'x'.repeat(4_000) });
    const { end, messages } = await run();
    expect(end).toMatchObject({ status: 'paused', reason: 'limit' });
    const [at, ...more] = wrapUps(messages);
    expect(more).toEqual([]);
    const text = messages[at!]!.content as string;
    expect(text).toContain('Finish the agreed items, core first, and start nothing else. Run the tests, then call finish.');
    const said = Number(/about (\d+) more repl/.exec(text)?.[1]);
    const real = messages.slice(at).filter((message) => message.role === 'assistant').length;
    expect(real).toBeGreaterThan(0);
    expect(Math.abs(said - real)).toBeLessThanOrEqual(1);
    expect(JSON.stringify(model.doGenerateCalls.at(-1)?.prompt)).toContain('running out');
    expect(meter.spent).toBeLessThanOrEqual(meter.limit);
  });

  it('shortens a result that is so long that not even the message would fit', async () => {
    const { run, model, events } = await job({
      limit: 60_000,
      result: (n) => (n < 3 ? 'short' : numbered(1, 9_000)),
    });
    const { messages } = await run();
    expect(events.filter((event) => event.type === 'wrap_up').length).toBe(1);
    const sent = JSON.stringify(model.doGenerateCalls[3]?.prompt);
    expect(sent).toContain('Cut here, because money is low. To read the rest, call read_file with start');
    expect(sent).toContain('running out');
    expect(wrapUps(messages).length).toBe(1);
  });

  it('comes again after the user adds money', async () => {
    const { run, meter, finishNext } = await job({ limit: 40_000, result: () => 'x'.repeat(4_000) });
    const first = await run();
    expect(first.end).toMatchObject({ status: 'paused', reason: 'limit' });
    meter.addMoney(30_000);
    const second = await run(first);
    expect(second.end).toMatchObject({ status: 'paused', reason: 'limit' });
    expect(second.steps).toBeGreaterThan(first.steps);
    expect(wrapUps(second.messages).length).toBe(2);
    meter.addMoney(50_000);
    finishNext();
    expect((await run(second)).end.status).toBe('finished');
    expect(meter.spent).toBeLessThanOrEqual(120_000);
  });

  it('makes no call at all when the limit is too small for one', async () => {
    const { run, model, meter } = await job({ limit: 500, result: () => '' });
    const { end, steps, messages } = await run();
    expect([end, steps]).toMatchObject([{ status: 'paused', reason: 'limit' }, 0]);
    expect([model.doGenerateCalls.length, meter.spent, wrapUps(messages).length]).toEqual([0, 0, 0]);
  });

  it('comes before every pause in 300 random jobs, with failed calls and results of any size', async () => {
    const random = seeded(5);
    let paused = 0;
    let shortened = 0;
    for (let run = 0; run < 300; run++) {
      const { prices } = bidders[random(3)]!;
      const scale = prices.output / terra.output;
      const { run: start, meter, model } = await job({
        limit: Math.ceil((12_000 + random(150_000)) * scale),
        prices,
        tokenBytes: 2.3 + random(30) / 10,
        callsPerStep: 1 + random(random(4) === 0 ? 12 : 3),
        result: () => numbered(1, 1 + random(random(5) === 0 ? 2_500 : 150)),
        output: (_n, allowance) => 1 + random(random(4) === 0 ? allowance : Math.min(allowance, 900)),
        fail: () => random(12) === 0,
      });
      const { end, messages } = await start();
      expect(meter.misses).toEqual([]);
      expect(meter.spent).toBeLessThanOrEqual(meter.limit);
      if (JSON.stringify(messages).includes('because money is low')) shortened++;
      if (end.status !== 'paused' || end.reason !== 'limit' || model.doGenerateCalls.length === 0) continue;
      paused++;
      expect(wrapUps(messages).length, `job ${run}`).toBe(1);
    }
    expect(paused).toBeGreaterThan(200);
    expect(shortened).toBeGreaterThan(20);
  });
});
