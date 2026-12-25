import { setTimeout as sleep } from 'node:timers/promises';
import { APICallError, generateText, NoContentGeneratedError, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import type { CallUsage, Meter } from '../meter.ts';

const MAX_OUTPUT_TOKENS = 8_000;
const CALL_TIMEOUT = 5 * 60_000;
/** Failed calls use up the free requests of the day too, so there are never more tries than this. */
export const MAX_TRIES = 3;
/** If a provider asks for a longer wait than this, pause the job instead of sitting still. */
const MAX_WAIT = 60_000;
/** Refused before any model did work, so there is nothing to pay for. */
const REFUSED = new Set([400, 401, 402, 403, 404, 413, 422, 429, 503]);

export type CallOptions = {
  model: LanguageModel;
  /** Anthropic models only cache what is marked. Other providers cache without being asked. */
  cacheMarkers?: boolean;
  /** A free model that suddenly costs money stops the job. */
  free?: boolean;
  instructions: string;
  tools: ToolSet;
  meter: Meter;
  signal?: AbortSignal | undefined;
  /** The most output one call may ask for. The meter can lower it. */
  maxOutputTokens?: number;
  /** The first wait after a failed try. The next one is four times as long. */
  retryDelayMs?: number;
  onWait?: (wait: { seconds: number; attempt: number; why: string }) => void;
};

type Reply = Pick<Awaited<ReturnType<typeof generateText>>, 'responseMessages' | 'toolCalls' | 'text'>;

export type CallResult =
  | { kind: 'reply'; reply: Reply; usage: CallUsage; allowance: number; cutOff: boolean }
  | { kind: 'limit' }
  | { kind: 'cancelled' }
  /** Worth trying again later. The work so far is fine. */
  | { kind: 'busy'; why: string }
  | { kind: 'failed'; why: string };

/**
 * One model call, with retries. This is the only place that calls a model, so nothing gets past
 * the meter. The SDK's own retries are off because they would. `prepare` runs before every try,
 * because a failed one can use up money too. It says whether to keep money for one more call.
 */
export async function callModel(
  options: CallOptions,
  messages: ModelMessage[],
  prepare: () => { keepNext: boolean } = () => ({ keepNext: false }),
): Promise<CallResult> {
  const { meter, signal, cacheMarkers = false, retryDelayMs = 1_000, maxOutputTokens = MAX_OUTPUT_TOKENS } = options;
  const marker = cacheMarkers ? { providerOptions: CACHE_MARKER } : {};
  for (let attempt = 1; ; attempt++) {
    const { keepNext } = prepare();
    const allowance = meter.reserve(messages, maxOutputTokens, keepNext);
    if (allowance === null) return { kind: 'limit' };
    const timeout = AbortSignal.timeout(CALL_TIMEOUT);
    let problem: Problem;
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
      if (options.free && usage.cost) {
        return { kind: 'failed', why: `This model should be free, but OpenRouter charged $${usage.cost} for it. The job stopped.` };
      }
      if (reply.finishReason !== 'error') {
        // Some providers say "tool calls" even when they stopped at the limit, so check the count too.
        const cutOff = reply.finishReason === 'length' || usage.outputTokens >= allowance;
        return { kind: 'reply', reply, usage, allowance, cutOff };
      }
      problem = { again: true, refused: false, wait: 0, why: 'The provider stopped in the middle of its answer.' };
    } catch (error) {
      problem = timeout.aborted
        ? { again: true, refused: false, wait: 0, why: `No answer after ${CALL_TIMEOUT / 60_000} minutes.` }
        : readProblem(error);
      meter.settle(problem.refused && !signal?.aborted ? 'refused' : null);
    }
    if (signal?.aborted) return { kind: 'cancelled' };
    if (!problem.again) return { kind: 'failed', why: problem.why };
    const wait = Math.max(problem.wait, retryDelayMs * 4 ** (attempt - 1));
    if (attempt >= MAX_TRIES || problem.wait > MAX_WAIT) return { kind: 'busy', why: problem.why };
    options.onWait?.({ seconds: Math.ceil(wait / 1000), attempt, why: problem.why });
    await sleep(wait, undefined, { signal }).catch(() => {});
    if (signal?.aborted) return { kind: 'cancelled' };
  }
}

type Problem = { again: boolean; refused: boolean; /** How long the server asks us to wait, in ms. */ wait: number; why: string };

/** Turns an error into a decision: is it worth another try, when, and could it have cost anything? */
export function readProblem(error: unknown, now = Date.now()): Problem {
  const text = error instanceof Error ? error.message : String(error);
  if (NoContentGeneratedError.isInstance(error)) return { again: true, refused: false, wait: 0, why: 'The provider sent an empty answer.' };
  if (!APICallError.isInstance(error)) return { again: false, refused: false, wait: 0, why: text };

  // An error can come inside a normal HTTP 200 answer. The SDK then says it is not worth a retry,
  // so read the code from the body. A 200 without a code is an answer that could not be read.
  const inside = Number((error.data as { code?: unknown } | undefined)?.code);
  const status = error.statusCode === 200 ? inside || 502 : error.statusCode;
  // No status at all means the connection broke.
  const again = status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;
  // A 200 means that a model may have done work before it failed.
  const refused = error.statusCode !== 200 && status !== undefined && REFUSED.has(status);

  const headers = error.responseHeaders ?? {};
  const retryAfter = headers['retry-after'];
  let wait = retryAfter === undefined ? 0 : Number(retryAfter) * 1000;
  if (Number.isNaN(wait)) wait = Date.parse(retryAfter!) - now || 0;
  // OpenRouter's own free limits have no Retry-After, only the time when they start again.
  const reset = Number(headers['x-ratelimit-reset']);
  const ownLimit = status === 429 && retryAfter === undefined && reset > now;
  if (ownLimit) wait = reset - now;

  const why =
    ownLimit ? `Your limit for free requests is reached. It starts again at ${new Date(reset).toISOString().slice(0, 16).replace('T', ' ')} UTC.`
    : status === 429 || status === 503 ? `The provider is too busy to answer. (${text})`
    : status === 401 ? 'OpenRouter did not accept the key in .env.'
    : status === 402 ? `Your OpenRouter account is out of credit. (${text})`
    : status === 404 ? `No provider offers this model at the agreed price right now. (${text})`
    : text;
  return { again, refused, wait: Math.max(0, wait), why };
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
