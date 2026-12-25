import type { Micros } from '@lowball/core/money.ts';
import type { ModelMessage } from 'ai';
import type { CallUsage } from '../meter.ts';
import { callModel, type CallOptions } from './call.ts';
import { oneLine } from '../text.ts';
import { COMPACT_ABOVE, compact, roughTokens } from './context.ts';
import type { FinishReport, ToolOutcome } from './tools.ts';
import { wrapUpIfLow } from './wrapup.ts';

export const MAX_STEPS = 60;
const REPEAT_WARN = 3;
const REPEAT_PAUSE = 5;
/** A cut-off reply costs its whole allowance and gets nothing done, so few in a row are enough. */
const CUT_OFF_PAUSE = 3;

export type LoopEvent =
  | { type: 'step'; n: number; text?: string; tool?: string; summary: string }
  | { type: 'tool_result'; n: number; ok: boolean; preview: string }
  | { type: 'usage'; n: number; usage: CallUsage; bytes: number }
  | { type: 'compacted'; saved: number }
  | { type: 'wrap_up'; calls: number }
  /** A call failed, and there will be another try after this many seconds. */
  | { type: 'waiting'; seconds: number; attempt: number; why: string };

/** `restart` never comes from the loop: the server was stopped in the middle of the job. */
export type PauseReason = 'limit' | 'repeat' | 'busy' | 'user' | 'restart';

export type LoopEnd<R = FinishReport> =
  | { status: 'finished'; report: R }
  | { status: 'stopped'; reason: 'cancelled' | 'steps' | 'no_finish' }
  | { status: 'paused'; reason: 'repeat' | 'user' | 'restart' }
  /** `short` is what is missing for one more call. */
  | { status: 'paused'; reason: 'limit'; short: Micros }
  /** `stuck`: trying again is no use until somebody does something, such as adding credit. */
  | { status: 'paused'; reason: 'busy'; why: string; stuck?: true }
  | { status: 'failed'; error: string };

/** What the loop says to the model. The scout and the bidders use the same loop with other words. */
export type LoopWords = {
  /** Sent once, after a reply without a tool call. */
  idle: string;
  /** What to do when money or steps run out. null means: say nothing. */
  wrapUp: string | null;
};

const WORK_WORDS: LoopWords = {
  idle: 'If the work is done, call finish. If it is not, carry on using the tools.',
  wrapUp: 'Finish the agreed items, core first, and start nothing else. Run the tests, then call finish.',
};

export type LoopOptions<R = FinishReport> = Omit<CallOptions, 'onWait'> & {
  task: string;
  runTool: (name: string, input: unknown) => Promise<ToolOutcome<R>>;
  onEvent?: (event: LoopEvent) => void;
  maxSteps?: number;
  words?: LoopWords;
  /** Carries on with a job that was paused, for example after the user added money. */
  resume?: { messages: ModelMessage[]; steps: number } | undefined;
  /** Called before every call, when the history is complete, so a job can be saved and carried on later. */
  onProgress?: (progress: { messages: ModelMessage[]; steps: number }) => void;
};

export type LoopResult<R = FinishReport> = { end: LoopEnd<R>; steps: number; messages: ModelMessage[] };

export async function runLoop<R = FinishReport>(options: LoopOptions<R>): Promise<LoopResult<R>> {
  const { signal, pause, runTool, onEvent = () => {}, maxSteps = MAX_STEPS, words = WORK_WORDS } = options;
  const messages: ModelMessage[] = options.resume?.messages ?? [{ role: 'user', content: options.task }];
  const repeats = new Map<string, number>();
  // A resumed job starts with this unset, so the wrap-up message can come again after more money.
  let wrapUpSent = words.wrapUp === null;
  let contextTokens = roughTokens(messages);
  let askedToFinish = false;
  let cutOffs = 0;
  let steps = options.resume?.steps ?? 0;
  const stop = (end: LoopEnd<R>) => ({ end, steps, messages });
  /** A user who can carry on later gets a pause. Without that, a stopped job is over. */
  const stopped = (): LoopEnd<R> => (pause?.aborted ? { status: 'paused', reason: 'user' } : { status: 'stopped', reason: 'cancelled' });
  const isStopped = () => Boolean(signal?.aborted || pause?.aborted);
  const callOptions: CallOptions = { ...options, onWait: (wait) => onEvent({ type: 'waiting', ...wait }) };

  const prepare = () => {
    const added = !wrapUpSent && words.wrapUp !== null && wrapUpIfLow(options.meter, messages, words.wrapUp);
    if (added) {
      wrapUpSent = true;
      onEvent({ type: 'wrap_up', calls: added.calls });
    }
    // Until the message is sent, keep enough for one more call, so it always comes before a pause.
    return { keepNext: !wrapUpSent };
  };

  while (true) {
    options.onProgress?.({ messages, steps });
    if (isStopped()) return stop(stopped());
    if (steps >= maxSteps) return stop({ status: 'stopped', reason: 'steps' });

    if (contextTokens > COMPACT_ABOVE) {
      const saved = compact(messages);
      if (saved > 0) onEvent({ type: 'compacted', saved });
    }

    if (words.wrapUp !== null && steps > 0 && steps === maxSteps - 2) {
      messages.push({ role: 'user', content: `You can send 2 more replies. ${words.wrapUp}` });
    }

    const call = await callModel(callOptions, messages, prepare);
    const bytes = options.meter.size?.(messages) ?? 0;
    if (call.kind === 'cancelled') return stop(stopped());
    if (call.kind === 'limit') return stop({ status: 'paused', reason: 'limit', short: options.meter.shortBy?.(messages) ?? 0 });
    if (call.kind === 'busy') return stop({ status: 'paused', reason: 'busy', why: call.why, ...(call.stuck && { stuck: true }) });
    if (call.kind === 'failed') return stop({ status: 'failed', error: call.why });
    const { reply, usage } = call;
    const n = ++steps;
    onEvent({ type: 'usage', n, usage, bytes });

    // A reply that ran out of room can hold half a file, or a command without its end. So nothing
    // in it is run, not even a call that looks whole. It is also left out of the history, because
    // a provider can refuse the broken calls and thinking in it.
    if (call.cutOff) {
      const doing = reply.toolCalls.map(({ toolName, input }) => describe(toolName, input)).join(', ');
      onEvent({ type: 'step', n, summary: `Reply cut off, so nothing was run${doing && `: ${doing}`}` });
      messages.push(cutOffMessage(call.allowance, doing));
      contextTokens = usage.inputTokens + roughTokens(messages.at(-1));
      if (++cutOffs >= CUT_OFF_PAUSE) return stop({ status: 'paused', reason: 'repeat' });
      continue;
    }
    cutOffs = 0;

    // Unchanged, because these can carry thinking data that the provider wants back.
    messages.push(...reply.responseMessages);
    const text = reply.text.trim();

    if (reply.toolCalls.length === 0) {
      onEvent({ type: 'step', n, summary: oneLine(text, 120) || 'No reply', ...(text && { text }) });
      if (askedToFinish) return stop({ status: 'stopped', reason: 'no_finish' });
      askedToFinish = true;
      messages.push({ role: 'user', content: words.idle });
      continue;
    }

    // The SDK has already answered calls whose input did not fit the schema.
    const answered = new Set(
      reply.responseMessages.flatMap((message) =>
        message.role === 'tool' ? message.content.flatMap((part) => ('toolCallId' in part ? [part.toolCallId] : [])) : [],
      ),
    );

    // Every call must get a result, even after the job has ended, or the history is not valid.
    const results: Array<{ toolCallId: string; toolName: string; outcome: ToolOutcome<R> }> = [];
    let end: LoopEnd<R> | null = null;
    for (const [index, { toolCallId, toolName, input }] of reply.toolCalls.entries()) {
      onEvent({ type: 'step', n, tool: toolName, summary: describe(toolName, input), ...(index === 0 && text && { text }) });
      const key = `${toolName} ${JSON.stringify(input)}`;
      const count = (repeats.get(key) ?? 0) + 1;
      if (!end) repeats.set(key, count);

      let outcome: ToolOutcome<R>;
      if (end) {
        outcome = { ok: false, output: 'Not run: the job had already stopped.' };
      } else if (isStopped()) {
        end = stopped();
        outcome = { ok: false, output: 'Not run: the user stopped the job.' };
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
        if (outcome.finish !== undefined) end = { status: 'finished', report: outcome.finish };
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

const cutOffMessage = (allowance: number, doing: string): ModelMessage => ({
  role: 'user',
  content:
    `Your last reply was cut off, because a reply can be ${allowance} tokens at most, thinking included. ` +
    `${doing ? `It was calling: ${doing}. ` : ''}Nothing in it was run and no file was changed. ` +
    'Work in smaller parts, with one tool call per reply. For a long file, use write_file for the first part, then add the rest with edit_file.',
});

function describe(tool: string, input: unknown): string {
  const { path, command, pattern } = (input ?? {}) as Record<string, unknown>;
  const detail = [pattern, command, path].find((value) => typeof value === 'string');
  return oneLine(detail ? `${tool} ${detail}` : tool, 120);
}
