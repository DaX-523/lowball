import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LanguageModelV4Content, LanguageModelV4GenerateResult } from '@ai-sdk/provider';
import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it } from 'vitest';
import { pricesOf } from '../../core/test/helpers.ts';
import { runLoop, type LoopEvent } from '../agent/loop.ts';
import { runTool, toolDefinitions, type ToolContext } from '../agent/tools.ts';
import { DealMeter } from '../meter.ts';
import { createWorkspace, type Workspace } from '../workspace.ts';
import { call, finish, makeRepo, reply, say, snapshot, tempDir } from './helpers.ts';

const BEFORE = 'export const a = 1;\nexport const b = 2;\n';
const terra = pricesOf('openai/gpt-6.1-terra');

let ws: Workspace;
let ctx: ToolContext;
beforeEach(async () => {
  ({ ws } = await createWorkspace(makeRepo({ 'src/a.js': BEFORE }), tempDir()));
  ctx = { ws, items: [{ id: 'job', title: 'x' }], sandbox: { run: () => Promise.reject(new Error('not used')) } };
});
const file = () => fs.readFileSync(path.join(ws.work, 'src/a.js'), 'utf8');

/** A reply that stopped because it ran out of output room. */
const cut = (content: LanguageModelV4Content[], cost?: number): LanguageModelV4GenerateResult => ({
  ...reply(content, 100, cost),
  finishReason: { unified: 'length', raw: 'length' },
});

/** The real loop, the real file tools and the real meter. Only the model is scripted. */
async function job(replies: LanguageModelV4GenerateResult[], limit = 10_000_000) {
  const meter = new DealMeter({ limit, prices: terra, fixedBytes: 1_000 });
  const events: LoopEvent[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({ doGenerate: async () => replies[n++]! });
  const result = await runLoop({
    model, meter, instructions: 'rules', task: 'the job', tools: toolDefinitions, maxOutputTokens: 2_000, retryDelayMs: 0,
    runTool: (name, input) => runTool(ctx, name, input), onEvent: (event) => events.push(event),
  });
  const prompt = (index: number) => JSON.stringify(model.doGenerateCalls[index]?.prompt);
  return { ...result, meter, events, prompt, calls: model.doGenerateCalls.length };
}

describe('a reply that ran out of room', () => {
  // The first is what most providers send. The second is what one that tidies up JSON would send:
  // it fits the tool, so only the reason for stopping shows that half the file is missing.
  it.each([
    ['broken JSON', '{"path": "src/a.js", "content": "export const a = 1;\\nexport con'],
    ['JSON that looks whole', { path: 'src/a.js', content: 'export const a = 1;\nexport con' }],
  ])('does not run a write_file that is cut in the middle: %s', async (_name, input) => {
    const before = snapshot(ws.work);
    const seen: string[] = [];
    const { end, events, prompt } = await job([cut([call('write_file', input)]), reply([finish()])]);
    seen.push(prompt(1));
    expect(file()).toBe(BEFORE);
    expect(snapshot(ws.work)).toEqual(before);
    expect(end.status).toBe('finished');
    // The model is told, and the broken call is not sent back.
    expect(seen[0]).toContain('Your last reply was cut off, because a reply can be 2000 tokens at most');
    expect(seen[0]).toContain('It was calling: write_file');
    expect(seen[0]).toContain('Work in smaller parts');
    expect(seen[0]).not.toContain('export con');
    expect(events.filter((event) => event.type === 'step')[0]?.summary).toContain('Reply cut off, so nothing was run');
    expect(events.filter((event) => event.type === 'tool_result').length).toBe(1); // Only finish.
  });

  it('does not run the whole calls in it either', async () => {
    const edit = call('edit_file', { path: 'src/a.js', old_text: 'a = 1', new_text: 'a = 9' });
    await job([cut([say('Two changes.'), edit, call('write_file', '{"path": "src/b.js", "con')]), reply([finish()])]);
    expect(file()).toBe(BEFORE);
    expect(fs.existsSync(path.join(ws.work, 'src/b.js'))).toBe(false);
  });

  it('is noticed by its length when the provider gives another reason', async () => {
    const answer = reply([call('write_file', { path: 'src/a.js', content: 'half' })]);
    answer.usage.outputTokens = { total: 2_000, text: 2_000, reasoning: undefined };
    expect(answer.finishReason.unified).toBe('tool-calls');
    const { prompt } = await job([answer, reply([finish()])]);
    expect(file()).toBe(BEFORE);
    expect(prompt(1)).toContain('cut off');
  });

  it('cannot end the job with a cut-off finish, and handles a cut in the thinking', async () => {
    const { end, calls } = await job([cut([finish()]), cut([]), reply([finish()])]);
    expect([end.status, calls]).toEqual(['finished', 3]);
  });

  it('lets the model do the same work in smaller parts', async () => {
    const { end } = await job([
      cut([call('write_file', '{"path": "src/a.js", "content": "one\\ntw')]),
      reply([call('write_file', { path: 'src/a.js', content: 'one\n' })]),
      reply([call('edit_file', { path: 'src/a.js', old_text: 'one\n', new_text: 'one\ntwo\n' })]),
      reply([finish()]),
    ]);
    expect(end.status).toBe('finished');
    expect(file()).toBe('one\ntwo\n');
  });

  it('pauses when the money left cannot cover another try', async () => {
    const write = call('write_file', '{"path": "src/a.js", "content": "half');
    // Room for one call of 1,000 tokens at 5 micro-dollars each, and not for a second one.
    const { end, calls, meter, messages } = await job([cut([write], 0.0052)], 8_000);
    expect(end).toMatchObject({ status: 'paused', reason: 'limit' });
    expect(calls).toBe(1);
    expect(file()).toBe(BEFORE);
    expect(meter.spent).toBe(5_200);
    // The note is kept, so the model knows what happened if the user adds money.
    expect(JSON.stringify(messages)).toContain('cut off');
  });

  it('pauses after 3 in a row, and starts counting again after a good reply', async () => {
    const half = () => cut([call('write_file', '{"path": "src/a.js", "content": "half')]);
    const stuck = await job([half(), half(), half(), half()]);
    expect([stuck.end, stuck.calls]).toEqual([{ status: 'paused', reason: 'repeat' }, 3]);
    const look = () => reply([call('read_file', { path: 'src/a.js' })]);
    const fine = await job([half(), half(), look(), half(), half(), reply([finish()])]);
    expect(fine.end.status).toBe('finished');
    expect(file()).toBe(BEFORE);
  });
});
