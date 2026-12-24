import { afterEach, expect, it, vi } from 'vitest';
import { runLoop, type LoopEvent } from '../agent/loop.ts';
import { toolDefinitions, type FinishReport } from '../agent/tools.ts';
import { openModel } from '../models.ts';

afterEach(() => vi.unstubAllGlobals());

/** Checks what really goes over the wire, because the provider drops options it does not know without a word. */
async function record(modelId: string) {
  const bodies: Array<Record<string, any>> = [];
  const toolCall = (id: string, name: string, input: unknown) => ({
    id, type: 'function', function: { name, arguments: JSON.stringify(input) },
  });
  const turns = [
    [toolCall('1', 'read_file', { path: 'a.js' }), toolCall('2', 'read_file', { path: 'b.js' })],
    [toolCall('3', 'finish', { summary: 'ok', items: [] })],
  ];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return Response.json({
      id: 'x', model: modelId, object: 'chat.completion', created: 1,
      choices: [{
        index: 0,
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant', content: null, tool_calls: turns[bodies.length - 1],
          reasoning_details: [{ type: 'reasoning.text', text: 'hmm', signature: 'signed-by-provider', format: 'anthropic-claude-v1' }],
        },
      }],
      usage: {
        prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, cost: 0.0123,
        prompt_tokens_details: { cached_tokens: 800 },
      },
    });
  });
  const events: LoopEvent[] = [];
  const { end } = await runLoop({
    ...openModel(modelId, 'test-key'),
    instructions: 'rules', task: 'the job', tools: toolDefinitions,
    meter: { reserve: () => 4321, settle: () => {}, outlook: () => ({ low: false, calls: 99 }), overflow: () => 0 },
    runTool: async (name, input) =>
      name === 'finish' ? { ok: true, output: '', finish: input as FinishReport } : { ok: true, output: 'text' },
    onEvent: (event) => events.push(event),
  });
  expect(end.status).toBe('finished');
  return { bodies, usage: events.flatMap((event) => (event.type === 'usage' ? [event.usage] : [])) };
}

it('sends low reasoning effort and the allowance, and reads back the real cost', async () => {
  const { bodies, usage } = await record('openai/gpt-6.1-terra');
  expect(bodies[0]).toMatchObject({ model: 'openai/gpt-6.1-terra', reasoning: { effort: 'low' }, max_tokens: 4321, usage: { include: true } });
  expect(bodies[0]!.tools.length).toBe(7);
  expect(usage[0]).toEqual({ inputTokens: 1000, cachedTokens: 800, outputTokens: 50, cost: 0.0123 });
  expect(JSON.stringify(bodies)).not.toContain('cache_control');
});

it('marks the cache for Anthropic models, on the rules and the newest result only', async () => {
  const { bodies } = await record('anthropic/claude-sonnet-5.6');
  const marked = bodies[1]!.messages.filter((message: unknown) => JSON.stringify(message).includes('cache_control'));
  expect(marked.map((message: { role: string }) => message.role)).toEqual(['system', 'tool']);
  expect(marked[1].tool_call_id).toBe('2');
});

it('gives the provider its signed thinking back unchanged', async () => {
  const { bodies } = await record('anthropic/claude-sonnet-5.6');
  const assistant = bodies[1]!.messages.find((message: { role: string }) => message.role === 'assistant');
  expect(assistant.reasoning_details).toEqual([
    expect.objectContaining({ text: 'hmm', signature: 'signed-by-provider' }),
  ]);
});
