import { setTimeout as sleep } from 'node:timers/promises';
import { APICallError, generateText, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { COMPACT_ABOVE, compact, roughTokens } from './context.ts';
import type { FinishReport, ToolOutcome } from './tools.ts';

export const MAX_STEPS = 60;
const MAX_OUTPUT_TOKENS = 8_000;
const CALL_TIMEOUT = 5 * 60_000;
const MAX_TRIES = 3;
const REPEAT_WARN = 3;
const REPEAT_PAUSE = 5;

export type CallUsage = {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** What OpenRouter says the call cost, in dollars. */
  cost: number | undefined;
};

/**
 * The loop asks before every model call and reports after it. Milestone 2 puts the real meter
 * behind this. `reserve` returns how many output tokens the call may use, or null to refuse it.
 */
export type Meter = {
  reserve(messages: ModelMessage[], maxOutputTokens: number): number | null;
  /** null means the call failed and its cost is unknown. */
  settle(usage: CallUsage | null): void;
};

export type LoopEvent =
  | { type: 'step'; n: number; text?: string; tool?: string; summary: string }
  | { type: 'tool_result'; n: number; ok: boolean; preview: string }
  | { type: 'usage'; n: number; usage: CallUsage }
  | { type: 'compacted'; saved: number };

export type LoopEnd =
  | { status: 'finished'; report: FinishReport }
  | { status: 'stopped'; reason: 'cancelled' | 'steps' | 'no_finish' }
  | { status: 'paused'; reason: 'limit' | 'repeat' }
  | { status: 'failed'; error: string };

export type LoopOptions = {
  model: LanguageModel;
  /** Anthropic models only cache what is marked. Other providers cache without being asked. */
  cacheMarkers?: boolean;
  instructions: string;
  task: string;
  tools: ToolSet;
  runTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  meter: Meter;
  onEvent?: (event: LoopEvent) => void;
  signal?: AbortSignal | undefined;
  maxSteps?: number;
  retryDelayMs?: number;
};

export async function runLoop(options: LoopOptions): Promise<{ end: LoopEnd; steps: number; messages: ModelMessage[] }> {
  const { signal, runTool, onEvent = () => {}, maxSteps = MAX_STEPS } = options;
  const messages: ModelMessage[] = [{ role: 'user', content: options.task }];
  const repeats = new Map<string, number>();
  let contextTokens = 0;
  let askedToFinish = false;
  let steps = 0;
  const stop = (end: LoopEnd) => ({ end, steps, messages });

  while (true) {
    if (signal?.aborted) return stop({ status: 'stopped', reason: 'cancelled' });
    if (steps >= maxSteps) return stop({ status: 'stopped', reason: 'steps' });

    if (contextTokens > COMPACT_ABOVE) {
      const saved = compact(messages);
      if (saved > 0) onEvent({ type: 'compacted', saved });
    }

    const call = await callModel(options, messages);
    if (call.kind === 'end') return stop(call.end);
    const { reply, usage } = call;
    const n = ++steps;
    onEvent({ type: 'usage', n, usage });

    // Unchanged, because these can carry thinking data that the provider wants back.
    messages.push(...reply.responseMessages);
    const text = reply.text.trim();

    if (reply.toolCalls.length === 0) {
      onEvent({ type: 'step', n, summary: oneLine(text) || 'No reply', ...(text && { text }) });
      if (askedToFinish) return stop({ status: 'stopped', reason: 'no_finish' });
      askedToFinish = true;
      messages.push({ role: 'user', content: 'If the work is done, call finish. If it is not, carry on using the tools.' });
      continue;
    }

    // The SDK has already answered calls whose input did not fit the schema.
    const answered = new Set(
      reply.responseMessages.flatMap((message) =>
        message.role === 'tool' ? message.content.flatMap((part) => ('toolCallId' in part ? [part.toolCallId] : [])) : [],
      ),
    );

    // Every call must get a result, even after the job has ended, or the history is not valid.
    const results: Array<{ toolCallId: string; toolName: string; outcome: ToolOutcome }> = [];
    let end: LoopEnd | null = null;
    for (const [index, { toolCallId, toolName, input }] of reply.toolCalls.entries()) {
      onEvent({ type: 'step', n, tool: toolName, summary: describe(toolName, input), ...(index === 0 && text && { text }) });
      const key = `${toolName} ${JSON.stringify(input)}`;
      const count = (repeats.get(key) ?? 0) + 1;
      if (!end) repeats.set(key, count);

      let outcome: ToolOutcome;
      if (end) {
        outcome = { ok: false, output: 'Not run: the job had already stopped.' };
      } else if (signal?.aborted) {
        end = { status: 'stopped', reason: 'cancelled' };
        outcome = { ok: false, output: 'Not run: the job was cancelled.' };
      } else if (count >= REPEAT_PAUSE) {
        end = { status: 'paused', reason: 'repeat' };
        outcome = { ok: false, output: `Not run: this is the same call for the ${count}th time. The job is paused.` };
      } else if (answered.has(toolCallId)) {
        onEvent({ type: 'tool_result', n, ok: false, preview: 'The input did not fit the tool' });
        continue;
      } else {
        try {
          outcome = await runTool(toolName, input);
        } catch (error) {
          end = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
          outcome = { ok: false, output: 'Not run: the sandbox stopped working.' };
        }
        if (count >= REPEAT_WARN) {
          outcome = { ...outcome, output: `${outcome.output}\n[You have made this exact call ${count} times. Try something else.]` };
        }
        // Running the same tests again after an edit is normal work, not a loop.
        if (outcome.ok && (toolName === 'edit_file' || toolName === 'write_file')) {
          repeats.clear();
          repeats.set(key, count);
        }
        if (outcome.finish) end = { status: 'finished', report: outcome.finish };
      }
      onEvent({ type: 'tool_result', n, ok: outcome.ok, preview: outcome.output.slice(0, 400) });
      if (!answered.has(toolCallId)) results.push({ toolCallId, toolName, outcome });
    }

    if (results.length > 0) {
      messages.push({
        role: 'tool',
        content: results.map(({ toolCallId, toolName, outcome }) => ({
          type: 'tool-result',
          toolCallId,
          toolName,
          output: { type: outcome.ok ? 'text' : 'error-text', value: outcome.output },
        })),
      });
    }
    contextTokens = usage.inputTokens + usage.outputTokens + roughTokens(results);
    if (end) return stop(end);
  }
}

type Reply = Pick<Awaited<ReturnType<typeof generateText>>, 'responseMessages' | 'toolCalls' | 'text'>;

/** One model call, with retries. The SDK's own retries are off because they would skip the meter. */
async function callModel(
  options: LoopOptions,
  messages: ModelMessage[],
): Promise<{ kind: 'reply'; reply: Reply; usage: CallUsage } | { kind: 'end'; end: LoopEnd }> {
  const { meter, signal, cacheMarkers = false, retryDelayMs = 1_000 } = options;
  const marker = cacheMarkers ? { providerOptions: CACHE_MARKER } : {};
  for (let attempt = 1; ; attempt++) {
    const allowance = meter.reserve(messages, MAX_OUTPUT_TOKENS);
    if (allowance === null) return { kind: 'end', end: { status: 'paused', reason: 'limit' } };
    const timeout = AbortSignal.timeout(CALL_TIMEOUT);
    try {
      const reply = await generateText({
        model: options.model,
        instructions: { role: 'system', content: options.instructions, ...marker },
        messages: cacheMarkers ? markLast(messages) : messages,
        tools: options.tools,
        maxOutputTokens: allowance,
        maxRetries: 0,
        abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const metadata = reply.finalStep.providerMetadata?.openrouter as { usage?: { cost?: number } } | undefined;
      const usage: CallUsage = {
        inputTokens: reply.usage.inputTokens ?? 0,
        cachedTokens: reply.usage.inputTokenDetails.cacheReadTokens ?? 0,
        outputTokens: reply.usage.outputTokens ?? 0,
        cost: metadata?.usage?.cost,
      };
      meter.settle(usage);
      return { kind: 'reply', reply, usage };
    } catch (error) {
      meter.settle(null);
      if (signal?.aborted) return { kind: 'end', end: { status: 'stopped', reason: 'cancelled' } };
      const again = timeout.aborted || (APICallError.isInstance(error) && error.isRetryable);
      if (!again || attempt >= MAX_TRIES) {
        const message = error instanceof Error ? error.message : String(error);
        return { kind: 'end', end: { status: 'failed', error: message } };
      }
      await sleep(retryDelayMs * 4 ** (attempt - 1), undefined, { signal }).catch(() => {});
    }
  }
}

const CACHE_MARKER = { openrouter: { cacheControl: { type: 'ephemeral' } } };

/**
 * Marks the end of the history, so the next call can reuse everything up to here.
 * It returns a copy: the saved history stays exactly as the provider sent it. Only the last
 * part is marked, because Anthropic allows four markers per call and a marker on the whole
 * message would be copied to every tool result in it.
 */
function markLast(messages: ModelMessage[]): ModelMessage[] {
  const last = messages.at(-1);
  if (!last) return messages;
  if (last.role !== 'tool') return [...messages.slice(0, -1), { ...last, providerOptions: CACHE_MARKER }];
  const content = last.content.map((part, index) =>
    index === last.content.length - 1 ? { ...part, providerOptions: CACHE_MARKER } : part,
  );
  return [...messages.slice(0, -1), { ...last, content }];
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').slice(0, 120);

function describe(tool: string, input: unknown): string {
  const { path, command, pattern } = (input ?? {}) as Record<string, unknown>;
  const detail = [pattern, command, path].find((value) => typeof value === 'string');
  return oneLine(detail ? `${tool} ${detail}` : tool);
}
