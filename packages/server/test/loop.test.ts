import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { runLoop, type LoopEvent, type LoopOptions } from '../agent/loop.ts';
import { toolDefinitions, type FinishReport, type ToolOutcome } from '../agent/tools.ts';
import type { Meter } from '../meter.ts';
import { call, finish, reply, say } from './helpers.ts';

type Reply = ReturnType<typeof reply>;

function setup(replies: Array<Reply | Error> | ((n: number, promptTokens: number) => Reply | Error), more: Partial<LoopOptions> = {}) {
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const next = typeof replies === 'function' ? replies(++n, JSON.stringify(prompt).length / 4) : replies[n++];
      if (!next) throw new Error('The script has run out of replies');
      if (next instanceof Error) throw next;
      return next;
    },
  });
  const events: LoopEvent[] = [];
  const runTool = vi.fn(async (name: string, input: unknown): Promise<ToolOutcome> =>
    name === 'finish' ? { ok: true, output: 'Job ended.', finish: input as FinishReport } : { ok: true, output: `ran ${name}` },
  );
  const meter = { reserve: vi.fn<Meter['reserve']>((_messages, max) => max), settle: vi.fn<Meter['settle']>(), outlook: () => ({ low: false, calls: 99 }), overflow: () => 0 };
  const options: LoopOptions = {
    model, runTool, meter, instructions: 'rules', task: 'the job', tools: toolDefinitions,
    onEvent: (event) => events.push(event), retryDelayMs: 1, ...more,
  };
  return { model, events, runTool, meter, run: (resume?: LoopOptions['resume']) => runLoop({ ...options, resume }) };
}

const read = (path = 'a.js') => call('read_file', { path });
const apiError = (isRetryable: boolean) =>
  new APICallError({ message: 'busy', url: 'x', requestBodyValues: {}, statusCode: isRetryable ? 502 : 401, isRetryable });

/** Providers reject a history where a tool call has no result, or has two. */
function expectValidHistory(messages: Awaited<ReturnType<typeof runLoop>>['messages']) {
  const calls = messages.flatMap((m) =>
    m.role === 'assistant' && typeof m.content !== 'string' ? m.content.flatMap((p) => (p.type === 'tool-call' ? [p.toolCallId] : [])) : []);
  const results = messages.flatMap((m) =>
    m.role === 'tool' ? m.content.flatMap((p) => (p.type === 'tool-result' ? [p.toolCallId] : [])) : []);
  expect(results.toSorted()).toEqual(calls.toSorted());
}

describe('the normal path', () => {
  it('runs tools in order, then stops at finish', async () => {
    const { run, runTool, model } = setup([
      reply([say('Looking.'), read('a.js'), read('b.js')]),
      reply([finish()]),
    ]);
    const { end, steps, messages } = await run();
    expect(end).toMatchObject({ status: 'finished', report: { summary: 'Done.' } });
    expect(steps).toBe(2);
    expect(runTool.mock.calls.map(([name, input]) => [name, (input as { path?: string }).path])).toEqual([
      ['read_file', 'a.js'], ['read_file', 'b.js'], ['finish', undefined],
    ]);
    expectValidHistory(messages);
    // The second call must carry the first call's results.
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('ran read_file');
  });

  it('asks once for finish when there are no tool calls, then gives up', async () => {
    const { run, model } = setup([reply([say('All done!')]), reply([say('Really.')])]);
    expect((await run()).end).toEqual({ status: 'stopped', reason: 'no_finish' });
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('call finish');
  });

  it('answers calls that come after finish, without running them', async () => {
    const { run, runTool } = setup([reply([finish(), read()])]);
    const { messages } = await run();
    expect(runTool).toHaveBeenCalledTimes(1);
    expectValidHistory(messages);
  });
});

describe('mistakes by the model', () => {
  it('sends tool errors back and carries on', async () => {
    const { run, runTool, model } = setup([reply([read('../x')]), reply([finish()])]);
    runTool.mockResolvedValueOnce({ ok: false, output: 'Refused "../x"' });
    expect((await run()).end.status).toBe('finished');
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('error-text');
  });

  it('survives input that does not fit, is not JSON, or names a missing tool', async () => {
    const { run, runTool, messages } = await (async () => {
      const s = setup([
        reply([call('read_file', { wrong: 1 }), call('read_file', '{"path": "a.j'), call('no_such_tool', {}), read()]),
        reply([finish()]),
      ]);
      const result = await s.run();
      return { run: result, runTool: s.runTool, messages: result.messages };
    })();
    expect(run.end.status).toBe('finished');
    expect(runTool).toHaveBeenCalledTimes(2); // The good read and finish.
    expectValidHistory(messages);
  });

  it('warns at the 3rd identical call and pauses at the 5th', async () => {
    const { run, runTool, model } = setup(() => reply([read()]));
    const { end, messages } = await run();
    expect(end).toEqual({ status: 'paused', reason: 'repeat' });
    expect(runTool).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(model.doGenerateCalls[2]?.prompt)).not.toContain('exact call');
    expect(JSON.stringify(model.doGenerateCalls[3]?.prompt)).toContain('exact call 3 times');
    expectValidHistory(messages);
  });

  it('lets the same test command run again after each edit', async () => {
    const { run } = setup((n) =>
      n > 16 ? reply([finish()])
      : n % 2 ? reply([call('run_command', { command: 'npm test' })])
      : reply([call('edit_file', { path: 'a.js', old_text: `${n}`, new_text: 'x' })]));
    expect((await run()).end.status).toBe('finished');
  });

  it('says so when only 2 replies are left, and stops after 60', async () => {
    const { run, model } = setup((n) => reply([read(`${n}.js`)]));
    expect(await run()).toMatchObject({ end: { status: 'stopped', reason: 'steps' }, steps: 60 });
    expect(model.doGenerateCalls.length).toBe(60);
    expect(JSON.stringify(model.doGenerateCalls[57]?.prompt)).not.toContain('2 more replies');
    expect(JSON.stringify(model.doGenerateCalls[58]?.prompt)).toContain('You can send 2 more replies. Finish the agreed items');
  });
});

describe('money and failures', () => {
  it('sends every try through the meter, retries included', async () => {
    const { run, meter, model } = setup([apiError(true), apiError(true), reply([finish()], 100, 0.002)]);
    expect((await run()).end.status).toBe('finished');
    expect(model.doGenerateCalls.length).toBe(3);
    expect(meter.reserve).toHaveBeenCalledTimes(3);
    expect(meter.settle.mock.calls.map(([usage]) => (typeof usage === 'object' ? usage?.cost : usage) ?? null)).toEqual([null, null, 0.002]);
  });

  it('pauses after 3 tries, and at once when only the user can help', async () => {
    let answers = false;
    const busy = setup(() => (answers ? reply([finish()]) : apiError(true)));
    const first = await busy.run();
    expect(first.end).toEqual({ status: 'paused', reason: 'busy', why: 'busy' });
    expect(busy.model.doGenerateCalls.length).toBe(3);
    expect(busy.events.filter((event) => event.type === 'waiting').length).toBe(2);
    // Nothing is lost: the same history carries on when the provider is back.
    answers = true;
    expect((await busy.run(first)).end.status).toBe('finished');
    const badKey = setup(() => apiError(false));
    expect((await badKey.run()).end).toMatchObject({ status: 'paused', reason: 'busy', why: expect.stringContaining('did not accept the key') });
    expect(badKey.model.doGenerateCalls.length).toBe(1);
  });

  it('makes no call when the meter refuses, and passes on a smaller allowance', async () => {
    const refused = setup([]);
    refused.meter.reserve.mockReturnValue(null);
    expect((await refused.run()).end).toMatchObject({ status: 'paused', reason: 'limit' });
    expect(refused.model.doGenerateCalls.length).toBe(0);
    const tight = setup([reply([finish()])]);
    tight.meter.reserve.mockReturnValue(1234);
    await tight.run();
    expect(tight.model.doGenerateCalls[0]?.maxOutputTokens).toBe(1234);
  });

  it('fails instead of retrying when the sandbox breaks', async () => {
    const { run, runTool, model } = setup([reply([read(), read('b.js')])]);
    runTool.mockRejectedValueOnce(new Error('The sandbox stopped working'));
    const { end, messages } = await run();
    expect(end).toEqual({ status: 'failed', error: 'The sandbox stopped working' });
    expect(model.doGenerateCalls.length).toBe(1);
    expectValidHistory(messages);
  });

  it('stops when cancelled in the middle of a step', async () => {
    const cancel = new AbortController();
    const { run, runTool } = setup([reply([read('a.js'), read('b.js')])], { signal: cancel.signal });
    runTool.mockImplementationOnce(async () => {
      cancel.abort();
      return { ok: true, output: 'x' };
    });
    const { end, messages } = await run();
    expect(end).toEqual({ status: 'stopped', reason: 'cancelled' });
    expect(runTool).toHaveBeenCalledTimes(1);
    expectValidHistory(messages);
  });
});

describe('caching', () => {
  it('marks the rules and only the last result, and keeps the saved history clean', async () => {
    const { run, model } = setup([reply([read('a.js'), read('b.js')]), reply([finish()])], { cacheMarkers: true });
    const { messages } = await run();
    const prompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
    expect(prompt.match(/cacheControl/g)?.length).toBe(2);
    expect(JSON.stringify(messages)).not.toContain('cacheControl');
  });

  it('compacts a long history before the next call', async () => {
    const sizes: number[] = [];
    const { run, events } = setup((n, promptTokens) => {
      sizes.push(promptTokens);
      return reply([n > 14 ? finish() : read(`${n}.js`)], promptTokens);
    }, {
      runTool: async (name, input) =>
        name === 'finish' ? { ok: true, output: '', finish: input as FinishReport } : { ok: true, output: 'x'.repeat(24_000) },
    });
    const { messages } = await run();
    const compactions = events.filter((event) => event.type === 'compacted').length;
    // Without compaction this would reach 84,000. It should also not compact at every step.
    expect(Math.max(...sizes)).toBeLessThan(67_000);
    expect(compactions).toBeGreaterThan(0);
    expect(compactions).toBeLessThan(4);
    expectValidHistory(messages);
  });
});
