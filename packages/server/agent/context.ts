import type { ModelMessage } from 'ai';

/** Start compacting above this many tokens. */
export const COMPACT_ABOVE = 60_000;
const KEEP_STEPS = 6;
/** Not worth breaking the provider's cache for less than this. */
const MIN_SAVED_TOKENS = 15_000;
const MARK = '[Old result removed]';

/** A rough size for deciding when to compact. The meter must not use this: it is not a worst case. */
export const roughTokens = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value) ?? '') / 4);

/**
 * Replaces old tool results with one line each and keeps the last 6 steps in full.
 * It works in one big batch, or not at all, because every change to old messages makes the
 * provider read the whole history again at full price. Returns the tokens saved, roughly.
 */
export function compact(messages: ModelMessage[]): number {
  const steps = messages.flatMap((message, index) => (message.role === 'assistant' ? [index] : []));
  const keepFrom = steps.at(-KEEP_STEPS);
  if (keepFrom === undefined || steps.length <= KEEP_STEPS) return 0;

  const calls = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'assistant' || typeof message.content === 'string') continue;
    for (const part of message.content) {
      if (part.type === 'tool-call') calls.set(part.toolCallId, `${part.toolName} ${JSON.stringify(part.input)}`);
    }
  }

  let saved = 0;
  const replaced = new Map<number, ModelMessage>();
  for (const [index, message] of messages.slice(0, keepFrom).entries()) {
    if (message.role !== 'tool') continue;
    const content = message.content.map((part) => {
      if (part.type !== 'tool-result' || !('value' in part.output)) return part;
      const text = typeof part.output.value === 'string' ? part.output.value : JSON.stringify(part.output.value);
      if (text.startsWith(MARK)) return part;
      const call = (calls.get(part.toolCallId) ?? part.toolName).slice(0, 160);
      const line = `${MARK} ${call} gave ${text.length} characters. Call it again if you need it.`;
      if (line.length >= text.length) return part;
      saved += roughTokens(text) - roughTokens(line);
      return { ...part, output: { type: 'text' as const, value: line } };
    });
    replaced.set(index, { ...message, content });
  }
  if (saved < MIN_SAVED_TOKENS) return 0;
  for (const [index, message] of replaced) messages[index] = message;
  return saved;
}
