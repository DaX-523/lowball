import { setTimeout as sleep } from 'node:timers/promises';
import { APICallError, generateText, NoContentGeneratedError, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import type { CallUsage, Meter } from '../meter.ts';

const MAX_OUTPUT_TOKENS = 8_000;
const CALL_TIMEOUT = 5 * 60_000;
/** Failed calls use up the free requests of the day too, so there are never more tries than this. */
export const MAX_TRIES = 3;
/**
 * If somebody asks for a longer wait than this, pause the job instead of sitting still. It is a minute,
 * and a little more, because limits per minute are common and two clocks never quite agree.
 */
const MAX_WAIT = 65_000;
/** Wrong key, no credit, no provider at our price: a retry is no use now, but the job itself is fine. */
const STUCK = new Set([401, 402, 404]);
/** The provider gave up waiting. A model may have worked, and somebody may charge for it. */
const TIMEOUTS = new Set([408, 504, 524]);

export type CallOptions = {
  model: LanguageModel;
  /** Anthropic models only cache what is marked. Other providers cache without being asked. */
  cacheMarkers?: boolean;
  /** A free model that suddenly costs money stops the job. */
  free?: boolean;
  instructions: string;
  tools: ToolSet;
  meter: Meter;
  /** Ends a call at once. Its cost is then unknown, so the full hold counts. */
  signal?: AbortSignal | undefined;
  /** Starts nothing new, but lets a call that is under way finish, so its real cost is known. */
  pause?: AbortSignal | undefined;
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
  /** Worth trying again later, or after the user has added credit. The work so far is fine. */
  | { kind: 'busy'; why: string; stuck?: true }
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
  const { meter, signal, pause, cacheMarkers = false, retryDelayMs = 1_000, maxOutputTokens = MAX_OUTPUT_TOKENS } = options;
  const marker = cacheMarkers ? { providerOptions: CACHE_MARKER } : {};
  for (let attempt = 1; ; attempt++) {
    const { keepNext } = prepare();
    const allowance = meter.reserve(messages, maxOutputTokens, keepNext);
    if (allowance === null) return meter.stoppedBy ? { kind: 'busy', why: meter.stoppedBy, stuck: true } : { kind: 'limit' };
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
        cacheWriteTokens: reply.usage.inputTokenDetails.cacheWriteTokens ?? 0,
        outputTokens: reply.usage.outputTokens ?? 0,
        thinkingTokens: reply.usage.outputTokenDetails.reasoningTokens ?? 0,
        cost: metadata?.usage?.cost,
      };
      meter.settle(usage);
      if (options.free && usage.cost) {
        return { kind: 'failed', why: `This model should be free, but OpenRouter charged $${usage.cost} for it. The job stopped.` };
      }
      // The provider package turns the reason "error" into "other", so look at the raw one too.
      if (reply.finishReason !== 'error' && reply.rawFinishReason !== 'error') {
        // Some providers say "tool calls" even when they stopped at the limit, so check the count too.
        const cutOff = reply.finishReason === 'length' || usage.outputTokens >= allowance;
        return { kind: 'reply', reply, usage, allowance, cutOff };
      }
      problem = { again: true, refused: false, wait: 0, why: 'The provider stopped in the middle of its answer.' };
    } catch (error) {
      problem = timeout.aborted
        ? { again: true, refused: false, wait: 0, why: `No answer after ${CALL_TIMEOUT / 60_000} minutes.` }
        : readProblem(error, options.free);
      meter.settle(problem.refused && !signal?.aborted ? 'refused' : null);
    }
    if (signal?.aborted) return { kind: 'cancelled' };
    if (problem.stuck) return { kind: 'busy', why: problem.why, stuck: true };
    if (!problem.again) return { kind: 'failed', why: problem.why };
    const wait = Math.max(problem.wait, retryDelayMs * 4 ** (attempt - 1));
    if (attempt >= MAX_TRIES || problem.wait > MAX_WAIT) return { kind: 'busy', why: problem.why };
    if (!pause?.aborted) {
      options.onWait?.({ seconds: Math.ceil(wait / 1000), attempt, why: problem.why });
      await sleep(wait, undefined, { signal: anyOf(signal, pause) }).catch(() => {});
    }
    if (signal?.aborted || pause?.aborted) return { kind: 'cancelled' };
  }
}

/** One signal for two. undefined when there are none. */
export function anyOf(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const real = signals.filter((signal) => signal !== undefined);
  return real.length > 0 ? AbortSignal.any(real) : undefined;
}

type Problem = {
  again: boolean;
  /** Somebody has to do something first, such as adding credit. So pause at once and keep the work. */
  stuck?: boolean;
  /** The provider returned an error and no output, so the call cost nothing. */
  refused: boolean;
  /** How long the server asks us to wait, in ms. */
  wait: number;
  why: string;
};

/** Turns an error into a decision: is it worth another try, when, and could it have cost anything? */
export function readProblem(error: unknown, free = false, now = Date.now()): Problem {
  const text = error instanceof Error ? error.message : String(error);
  if (NoContentGeneratedError.isInstance(error)) return { again: true, refused: false, wait: 0, why: 'The provider sent an empty answer.' };
  if (error instanceof BrokenConnection) return { again: true, refused: false, wait: 0, why: text };
  if (!APICallError.isInstance(error)) return { again: false, refused: false, wait: 0, why: text };

  // `honestStatus` has already turned an error without output into a real HTTP error. So a 200 here
  // is an error that came after some output, or an answer that was cut off or could not be read.
  const inside = Number((error.data as { code?: unknown } | undefined)?.code);
  const status = error.statusCode === 200 ? inside || 502 : error.statusCode;
  // No status at all means the connection broke.
  const again = status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;
  // Free only if the provider itself says that it failed, and sent no output with it. After a
  // timeout, a broken connection or a cut answer nobody knows, so the full hold stays.
  const refused = error.statusCode !== undefined && error.statusCode !== 200 && !TIMEOUTS.has(error.statusCode) && isErrorBody(error.responseBody);

  const headers = error.responseHeaders ?? {};
  const retryAfter = headers['retry-after'];
  let wait = retryAfter === undefined ? 0 : Number(retryAfter) * 1000;
  if (Number.isNaN(wait)) wait = Date.parse(retryAfter!) - now || 0;
  // OpenRouter's own limits have no Retry-After, only the time when they start again. That can be
  // within a minute, also for paid models, or tomorrow, when the free requests of the day are gone.
  const reset = Number(headers['x-ratelimit-reset']);
  const ownLimit = status === 429 && retryAfter === undefined && reset > now;
  if (ownLimit) wait = reset - now;

  const why =
    ownLimit ? `${free ? 'Your limit for free requests' : 'A limit on requests'} is reached. It starts again at ${new Date(reset).toISOString().slice(0, 19).replace('T', ' ')} UTC. (${text})`
    : status === 429 || status === 503 ? `The provider is too busy to answer. (${text})`
    : status === 401 ? 'OpenRouter did not accept the key in .env.'
    : status === 402 ? `Your OpenRouter account is out of credit. Add some, then try again. (${text})`
    : status === 404 ? `No provider offers this model at the agreed price right now. (${text})`
    : text;
  return { again, stuck: STUCK.has(status ?? 0) || (ownLimit && wait > MAX_WAIT), refused, wait: Math.max(0, wait), why };
}

/** The connection failed, before the answer or in the middle of it. Nobody knows what the call cost. */
class BrokenConnection extends Error {}

/** An error object, and nothing that a model wrote. */
function isErrorBody(text: string | undefined): boolean {
  try {
    const body = JSON.parse(text ?? '') as { error?: unknown; choices?: unknown[] } | null;
    return Boolean(body?.error) && !body?.choices?.length;
  } catch {
    return false;
  }
}

/**
 * OpenRouter can report an error inside a normal HTTP 200 answer. The SDK then hides whether there
 * was any output, and says that a retry is no use. So an error without output gets the HTTP status
 * it should have had. An error that comes with output stays as it is, because it can cost money.
 */
export function honestStatus(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const broken = (error: unknown): never => {
      if (init?.signal?.aborted) throw error;
      throw new BrokenConnection(`The connection to OpenRouter broke. (${error instanceof Error ? error.message : error})`, { cause: error });
    };
    const response = await fetch(input, init).catch(broken);
    if (response.status !== 200) return response;
    const text = await response.text().catch(broken);
    const headers = new Headers(response.headers);
    // The text is already unpacked, so these no longer describe it.
    for (const name of ['content-encoding', 'content-length']) headers.delete(name);
    if (!isErrorBody(text)) return new Response(text, { status: 200, headers });
    const code = Number((JSON.parse(text) as { error: { code?: unknown } }).error.code);
    return new Response(text, { status: code >= 400 && code <= 599 ? code : 502, headers });
  };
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
