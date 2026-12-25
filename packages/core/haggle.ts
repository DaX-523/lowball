import { show, USD, type Currency, type Micros } from './money.ts';
import { price, type BidItem, type Calibration, type Kind, type PricedModel, type Quote } from './pricing.ts';

export const MAX_OFFERS = 3;

export type Voice = 'brisk' | 'plain' | 'careful';

/** One model's bid, with prices and calibration as they were when bidding started. */
export type PricedBid = PricedModel & {
  model: string;
  /** What the user sees, such as "Claude Sonnet". */
  name: string;
  voice: Voice;
  items: BidItem[];
  calibration: Calibration;
};

export type Choice = { model: string; name: string; items: BidItem[]; removed: BidItem[]; quote: Quote };

export type Answer = {
  /**
   * full: the whole bid, at its asking price
   * less: a smaller scope from the same model
   * other: the same offer, taken by another model
   * none: nobody can do it for this. `lowest` says what would work
   */
  kind: 'full' | 'less' | 'other' | 'none';
  choice: Choice | null;
  lowest: Choice | null;
  line: string;
};

const VALUE: Record<Kind, number> = { core: 0, tests: 10, docs: 3, cleanup: 1 };
const has = (bid: PricedBid, kind: Kind) => bid.items.some((item) => item.kind === kind);
const valueOf = (choice: Choice) => choice.items.reduce((sum, item) => sum + VALUE[item.kind], 0);

/**
 * Every scope this bid can be cut down to. The core item always stays, and so does every item of a
 * locked kind. A bid without a locked kind has no choices: the user refuses to lose that work.
 */
export function choicesFor(bid: PricedBid, locked: Kind[]): Choice[] {
  if (!locked.every((kind) => has(bid, kind))) return [];
  const optional = bid.items.filter((item) => item.kind !== 'core' && !locked.includes(item.kind));
  return Array.from({ length: 2 ** optional.length }, (_, mask) => {
    const removed = optional.filter((_item, bit) => mask & (1 << bit));
    const items = bid.items.filter((item) => !removed.includes(item));
    return { model: bid.model, name: bid.name, items, removed, quote: price(items, bid, bid.calibration) };
  });
}

/** The most valuable scope first, then the lowest limit. */
const best = (choices: Choice[]): Choice | undefined =>
  choices.toSorted((a, b) => valueOf(b) - valueOf(a) || a.quote.limit - b.quote.limit)[0];

/** Answers an offer with code only, so it is instant and free. The offer is compared with the limit. */
export function answer(
  offer: Micros,
  bids: PricedBid[],
  locked: Kind[],
  chosenModel: string,
  currency: Currency = USD,
): Answer {
  const chosen = bids.find((bid) => bid.model === chosenModel);
  if (!chosen) throw new Error(`${chosenModel} has no bid`);
  const all = bids.flatMap((bid) => choicesFor(bid, locked));
  const fits = all.filter((choice) => choice.quote.limit <= offer);
  const say = LINES[chosen.voice];
  const money = (amount: Micros) => show(amount, currency);

  if (all.length === 0) return { kind: 'none', choice: null, lowest: null, line: cannotLock(bids, locked) };
  // When the chosen bid lacks a locked kind, more money would not help, so the price is not the reason.
  const lacking = locked.filter((kind) => !has(chosen, kind));
  const no = (amount: string) => (lacking.length > 0 ? `My bid has no ${eitherOf(lacking)} item, and you locked that.` : say.no(amount));

  const own = best(fits.filter((choice) => choice.model === chosenModel));
  if (own) {
    const full = own.removed.length === 0;
    const line = full
      ? say.full(money(own.quote.limit), own, offer > own.quote.limit)
      : say.less(money(own.quote.limit), own);
    return { kind: full ? 'full' : 'less', choice: own, lowest: null, line };
  }

  const other = best(fits);
  if (other) {
    const line = `${no(money(offer))} ${other.name} can, for ${money(other.quote.limit)} at most: ${work(other)}. ${leftOut(other)}`;
    return { kind: 'other', choice: other, lowest: null, line };
  }

  const lowest = all.toSorted((a, b) => a.quote.limit - b.quote.limit)[0]!;
  const who = lowest.model === chosenModel ? 'My lowest price' : `The lowest price is from ${lowest.name}. It`;
  const asked = money(lowest.quote.limit);
  // Amounts are rounded for the screen, so the offer and the lowest price can look the same.
  const same = asked === money(offer);
  const enough = same ? ` An offer of ${asked.replace('under ', '')} is enough.` : '';
  const line = `${no(same ? 'that' : money(offer))} ${who} is ${asked}.${enough} That buys: ${work(lowest)}. ${leftOut(lowest)}`;
  return { kind: 'none', choice: null, lowest, line };
}

// ---------------------------------------------------------------- the words

const joined = (parts: string[], last = 'and') =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} ${last} ${parts.at(-1)}`;
const eitherOf = (kinds: Kind[]) => joined(kinds, 'or');

/** Says which lock cannot be kept, because no offer can fix that. */
function cannotLock(bids: PricedBid[], locked: Kind[]): string {
  const missing = locked.filter((kind) => !bids.some((bid) => has(bid, kind)));
  return missing.length > 0
    ? `No bid has a ${eitherOf(missing)} item, so there is nothing to lock. Unlock ${joined(missing)}, then make your offer again.`
    : `No single bid has ${joined(locked)} items together. Unlock one of them, then make your offer again.`;
}

/** "Add a test" becomes "add a test", but "README fixes" stays as it is. */
const inSentence = (item: BidItem) => item.title.trim().replace(/[.\s]+$/, '').replace(/^[A-Z](?=[a-z\s])/, (letter) => letter.toLowerCase());

const work = (choice: Choice) => joined(choice.items.map(inSentence));
/** Always says what was removed, by name. */
const leftOut = (choice: Choice) =>
  choice.removed.length > 0 ? `Left out: ${joined(choice.removed.map(inSentence))}.` : 'Nothing is left out.';

const LINES: Record<Voice, {
  full: (limit: string, choice: Choice, offeredMore: boolean) => string;
  less: (limit: string, choice: Choice) => string;
  no: (offer: string) => string;
}> = {
  brisk: {
    full: (limit, choice, more) => `${more ? `No need to pay more. ` : ''}Deal at ${limit}, tops: ${work(choice)}. ${leftOut(choice)}`,
    less: (limit, choice) => `${limit}, tops, gets you this: ${work(choice)}. ${leftOut(choice)}`,
    no: (offer) => `Can't do it for ${offer}.`,
  },
  plain: {
    full: (limit, choice, more) => `${more ? 'That is more than I asked for. ' : ''}You pay ${limit} at most. I will ${work(choice)}. ${leftOut(choice)}`,
    less: (limit, choice) => `For ${limit} at most, I will ${work(choice)}. ${leftOut(choice)}`,
    no: (offer) => `I can't do it for ${offer}.`,
  },
  careful: {
    full: (limit, choice, more) => `${more ? 'You offered more than my price, so I will charge my price. ' : ''}It will cost ${limit} at most, and I will ${work(choice)}. ${leftOut(choice)}`,
    less: (limit, choice) => `I can keep it to ${limit} if I do less. I will ${work(choice)}. ${leftOut(choice)}`,
    no: (offer) => `I would not finish the job for ${offer}, so I won't promise it.`,
  },
};
