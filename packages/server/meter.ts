import { asSchema, type ModelMessage, type ToolSet } from 'ai';
import { dollarsToMicros, microsToPicos, picosToMicros, type Micros } from '@lowball/core/money.ts';
import {
  holdBack,
  LIKELY_BYTES,
  MIN_OUTPUT_TOKENS,
  ratesAt,
  STEP_TOKENS,
  WORST_BYTES,
  WORST_STEP,
  type ModelPrices,
} from '@lowball/core/pricing.ts';

/** What the meter needs from the wallet that all jobs share. */
export type SharedWallet = {
  hold(amount: Micros): number | null;
  settle(hold: number, amount: Micros): void;
  whyStopped(): string;
};

export type CallUsage = {
  inputTokens: number;
  /** Read from the cache, at a lower price. */
  cachedTokens: number;
  /** Written to the cache. Some models charge more for that. */
  cacheWriteTokens?: number;
  outputTokens: number;
  /** The part of the output that was thinking. */
  thinkingTokens?: number;
  /** What OpenRouter says the call cost, in dollars. */
  cost: number | undefined;
};

/** What the loop needs from a meter. It asks before every model call and reports after it. */
export type Meter = {
  /**
   * How many output tokens the next call may use, or null to refuse it. With `keepNext`, the
   * answer leaves enough money for one more call after this one.
   */
  reserve(messages: ModelMessage[], maxOutputTokens: number, keepNext: boolean): number | null;
  /** `refused` means no model did any work, so it cost nothing. null means the call failed and its cost is unknown. */
  settle(usage: CallUsage | 'refused' | null): void;
  /** `low` means the money left does not cover two more calls. `calls` is a rough count of what it does cover. */
  outlook(messages: ModelMessage[]): { low: boolean; calls: number };
  /** How many input tokens too big the next call is. 0 or less means it fits. */
  overflow(messages: ModelMessage[]): number;
  /** How many bytes a call with these messages sends. Next to the token count, this shows how a model counts. */
  size?(messages: ModelMessage[]): number;
  /** How much money is missing for the smallest next call. The user sees this at the limit. */
  shortBy?(messages: ModelMessage[]): Micros;
  /** Set when the last call was refused because of the limit for all jobs, not because of this deal. */
  stoppedBy?: string | null;
};

/** What one call really used. Saved for every call, because totals cannot show which part of a quote was wrong. */
export type CallRecord = {
  /** Everything that was sent, in bytes. */
  bytes: number;
  input: number;
  cached: number;
  written: number;
  output: number;
  thinking: number;
  /** In dollars, as OpenRouter says it. null if it did not. */
  cost: number | null;
};

export const recordOf = (usage: CallUsage, bytes: number): CallRecord => ({
  bytes, input: usage.inputTokens, cached: usage.cachedTokens, written: usage.cacheWriteTokens ?? 0,
  output: usage.outputTokens, thinking: usage.thinkingTokens ?? 0, cost: usage.cost ?? null,
});

export type ReserveMiss = { reserved: Micros; cost: Micros };

type Counted = { messages: number; inputTokens: number; outputTokens: number };
/** Enough to carry on after a restart. */
export type SavedMeter = { spent: Micros; reserved: Micros; limit: Micros; known: Counted | null; outputs: number[]; misses: ReserveMiss[] };

/** Room kept free for the wrap-up message, in worst-case tokens. */
export const WRAP_UP_TOKENS = 300;
/** Even after shortening, tool results keep about this many worst-case tokens. */
const SHORT_RESULTS = 1_000;

export const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '');

/** The size of everything in a call that is not a message. The quote must use this too. */
export async function fixedBytes(instructions: string, tools: ToolSet): Promise<number> {
  let bytes = Buffer.byteLength(instructions);
  for (const [name, tool] of Object.entries(tools)) {
    bytes += jsonBytes({ name, description: tool.description, parameters: await asSchema(tool.inputSchema).jsonSchema });
  }
  return bytes;
}

/**
 * Blocks any model call that could cross the limit.
 * Before a call it holds back the worst case. After the call it swaps that for the real cost.
 */
export class DealMeter implements Meter {
  spent: Micros = 0;
  reserved: Micros = 0;
  limit: Micros;
  /** Calls that cost more than was held back. This should stay empty, and must never be hidden. */
  readonly misses: ReserveMiss[] = [];
  /** Called after every change, so the amounts can be saved and shown before a call goes out. */
  onChange: () => void = () => {};
  stoppedBy: string | null = null;

  readonly #prices: ModelPrices;
  readonly #fixedBytes: number;
  readonly #replyTokens: number;
  readonly #testPrices: boolean;
  readonly #wallet: SharedWallet | undefined;
  /** The entry of the current call in the shared wallet. */
  #hold: number | null = null;
  /** What the provider counted in the last call, and how many messages that covered. */
  #known: Counted | null = null;
  #asked: { messages: number; inputTokens: number } | null = null;
  readonly #outputs: number[] = [];
  readonly #sizes = new WeakMap<ModelMessage, number>();

  /**
   * `replyTokens` is how long a planned reply is. The meter does not cut replies shorter than that if it can help it.
   * `testPrices` is dev mode: the model is free, so the cost comes from the tokens and `prices`.
   * `wallet` is the limit for all jobs together. A call needs a yes from both.
   */
  constructor(deal: { limit: Micros; prices: ModelPrices; fixedBytes: number; replyTokens?: number; testPrices?: boolean; wallet?: SharedWallet | undefined }, saved?: SavedMeter) {
    this.limit = deal.limit;
    this.#prices = deal.prices;
    this.#fixedBytes = deal.fixedBytes;
    this.#testPrices = deal.testPrices ?? false;
    this.#wallet = deal.wallet;
    this.#replyTokens = Math.max(deal.replyTokens ?? 0, MIN_OUTPUT_TOKENS);
    if (saved) {
      this.limit = saved.limit;
      // A hold that was never settled belongs to a call that a restart cut off. Nobody knows what it cost.
      this.spent = saved.spent + saved.reserved;
      this.#known = saved.known;
      this.#outputs.push(...saved.outputs);
      this.misses.push(...saved.misses);
    }
  }

  save(): SavedMeter {
    const { spent, reserved, limit, misses } = this;
    return { spent, reserved, limit, known: this.#known, outputs: [...this.#outputs], misses: [...misses] };
  }

  addMoney(amount: Micros): void {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError('Add an amount above zero');
    this.limit += amount;
    this.onChange();
  }

  reserve(messages: ModelMessage[], maxOutputTokens: number, keepNext: boolean): number | null {
    this.stoppedBy = null;
    const input = this.#worstInput(messages);
    const rates = ratesAt(this.#prices, input);
    const room = this.#left() - input * rates.dearestInput;
    let allowance = Math.min(maxOutputTokens, tokensFor(room, rates.output));
    if (allowance < MIN_OUTPUT_TOKENS) return null;
    if (keepNext) allowance = this.#allowanceBeforeNext(input, allowance);
    if (allowance < MIN_OUTPUT_TOKENS) return null;
    const worst = picosToMicros(input * rates.dearestInput + allowance * rates.output);
    if (this.#wallet) {
      this.#hold = this.#wallet.hold(worst);
      if (this.#hold === null) {
        this.stoppedBy = this.#wallet.whyStopped();
        return null;
      }
    }
    this.reserved = worst;
    this.#asked = { messages: messages.length, inputTokens: input };
    this.onChange();
    return allowance;
  }

  settle(usage: CallUsage | 'refused' | null): void {
    const before = this.spent;
    this.#settle(usage);
    if (this.#hold !== null) this.#wallet?.settle(this.#hold, this.spent - before);
    this.#hold = null;
    this.onChange();
  }

  #settle(usage: CallUsage | 'refused' | null): void {
    const reserved = this.reserved;
    this.reserved = 0;
    if (usage === 'refused') return;
    const cost = usage && this.#costOf(usage);
    // Nobody can say what this call cost, so count all that was held back for it.
    if (cost === null) {
      this.spent += reserved;
      return;
    }
    if (cost > reserved) this.misses.push({ reserved, cost });
    this.spent += cost;
    if (usage && usage.inputTokens > 0 && this.#asked) {
      this.#known = { messages: this.#asked.messages, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
      this.#outputs.push(usage.outputTokens);
    }
  }

  outlook(messages: ModelMessage[]): { low: boolean; calls: number } {
    const input = this.#worstInput(messages);
    const low = this.#left() < this.#twoCalls(input, this.#replyTokens);

    let left = this.#left();
    let calls = 0;
    let seen = this.#known?.inputTokens ?? 0;
    let fresh = Math.ceil(((input - seen) * WORST_BYTES) / LIKELY_BYTES);
    const output = this.#outputs.length > 0 ? this.#outputs.reduce((a, b) => a + b, 0) / this.#outputs.length : MIN_OUTPUT_TOKENS;
    let worst = input;
    while (calls < 99 && holdBack(this.#prices, worst) <= left) {
      const rates = ratesAt(this.#prices, seen + fresh);
      left -= seen * rates.repeated + fresh * rates.fresh + output * rates.output;
      calls++;
      seen += fresh;
      fresh = STEP_TOKENS;
      worst = seen + WORST_STEP;
    }
    return { low, calls };
  }

  overflow(messages: ModelMessage[]): number {
    const input = this.#worstInput(messages);
    const rates = ratesAt(this.#prices, input);
    return input - tokensFor(this.#left() - MIN_OUTPUT_TOKENS * rates.output, rates.dearestInput);
  }

  size(messages: ModelMessage[]): number {
    return this.#fixedBytes + this.#bytes(messages);
  }

  shortBy(messages: ModelMessage[]): Micros {
    return picosToMicros(Math.max(0, holdBack(this.#prices, this.#worstInput(messages)) - this.#left()));
  }

  #left(): number {
    return microsToPicos(this.limit - this.spent);
  }

  /**
   * What this call and the one after it can cost at worst, if this reply gets that much room.
   * The reply comes back as input next time, so a long reply makes the next call dearer too.
   */
  #twoCalls(input: number, replyTokens: number): number {
    const reply = (replyTokens * LIKELY_BYTES) / WORST_BYTES;
    const next = input + WRAP_UP_TOKENS + Math.max(WORST_STEP, reply + SHORT_RESULTS);
    return holdBack(this.#prices, input, replyTokens) + holdBack(this.#prices, next);
  }

  /** The most output this call may use, so that one more call is still possible after it. 0 if there is no such amount. */
  #allowanceBeforeNext(input: number, most: number): number {
    const fits = (allowance: number) => this.#twoCalls(input, allowance) <= this.#left();
    if (fits(most)) return most;
    let low = Math.min(this.#replyTokens, most);
    if (!fits(low)) return 0;
    let high = most;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (fits(middle)) low = middle;
      else high = middle;
    }
    return low;
  }

  /** One token for every 2 bytes, except where the provider has already counted for us. */
  #worstInput(messages: ModelMessage[]): number {
    const everything = Math.ceil((this.#fixedBytes + this.#bytes(messages)) / WORST_BYTES);
    if (!this.#known) return everything;
    const [reply, ...rest] = messages.slice(this.#known.messages);
    let added = Math.ceil(this.#bytes(rest) / WORST_BYTES);
    if (reply) {
      const worst = Math.ceil(this.#bytes([reply]) / WORST_BYTES);
      // Signed thinking is long in bytes but short in tokens. The provider has just counted this
      // reply, so twice that count is a safe worst case, and often a much smaller one.
      added += reply.role === 'assistant' ? Math.min(worst, this.#known.outputTokens * 2 + 50) : worst;
    }
    // Compaction only makes the counted part smaller, so the old count is still a safe worst case.
    return Math.min(everything, this.#known.inputTokens + added);
  }

  #bytes(messages: ModelMessage[]): number {
    let total = 0;
    for (const message of messages) {
      let size = this.#sizes.get(message);
      if (size === undefined) this.#sizes.set(message, (size = jsonBytes(message)));
      total += size;
    }
    return total;
  }

  /** null if neither the cost nor the tokens are known. */
  #costOf(usage: CallUsage): Micros | null {
    // A paid model that says it cost nothing did cost something, for example at a provider that the
    // user pays directly. If we believed the zero, the meter would stand still and never stop the job.
    const costsNothing = this.#prices.input === 0 && this.#prices.output === 0;
    if (!this.#testPrices && usage.cost !== undefined && Number.isFinite(usage.cost) && (usage.cost > 0 || (usage.cost === 0 && costsNothing))) return dollarsToMicros(usage.cost);
    if (!(usage.inputTokens > 0)) return null;
    const rates = ratesAt(this.#prices, usage.inputTokens);
    // A free provider may not say what it cached, so use what the quote assumes: all of the last call.
    const cachedTokens = this.#testPrices ? (this.#known?.inputTokens ?? 0) : usage.cachedTokens;
    const cached = Math.min(cachedTokens, usage.inputTokens);
    return picosToMicros(
      cached * rates.repeated + (usage.inputTokens - cached) * rates.dearestInput + usage.outputTokens * rates.output,
    );
  }
}

const tokensFor = (money: number, rate: number) => (rate === 0 ? (money < 0 ? -1 : Infinity) : Math.floor(money / rate));
