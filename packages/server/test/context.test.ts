import type { ModelMessage } from 'ai';
import { expect, it } from 'vitest';
import { compact } from '../agent/context.ts';

function history(steps: number, resultSize: number): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: 'the job' }];
  for (let i = 1; i <= steps; i++) {
    messages.push({
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: `c${i}`, toolName: 'read_file', input: { path: `file${i}.js` } }],
    });
    messages.push({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: `c${i}`, toolName: 'read_file', output: { type: 'text', value: 'x'.repeat(resultSize) } }],
    });
  }
  return messages;
}

const resultOf = (message: ModelMessage | undefined) => {
  const part = message?.role === 'tool' ? message.content[0] : undefined;
  return part?.type === 'tool-result' && part.output.type === 'text' ? part.output.value : '';
};

it('shortens old results to one line and keeps the last 6 steps in full', () => {
  const messages = history(20, 10_000);
  const original = structuredClone(messages);
  expect(compact(messages)).toBeGreaterThan(30_000);
  expect(messages.length).toBe(original.length);
  for (let step = 1; step <= 14; step++) {
    const line = resultOf(messages[step * 2]);
    expect(line).toContain(`file${step}.js`);
    expect(line).not.toContain('\n');
    expect(line.length).toBeLessThan(200);
  }
  expect(messages.slice(14 * 2 + 1)).toEqual(original.slice(14 * 2 + 1));
  // The job and the model's own messages are never touched.
  expect(messages.filter((m) => m.role !== 'tool')).toEqual(original.filter((m) => m.role !== 'tool'));
});

it('waits for a big batch instead of breaking the cache every step', () => {
  const messages = history(20, 10_000);
  compact(messages);
  const after = structuredClone(messages);
  messages.push(...history(1, 10_000).slice(1));
  expect(compact(messages)).toBe(0);
  expect(messages.slice(0, after.length)).toEqual(after);
});

it('does nothing to a short history', () => {
  const messages = history(6, 100_000);
  expect(compact(messages)).toBe(0);
});
