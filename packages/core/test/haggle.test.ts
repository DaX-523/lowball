import { describe, expect, it } from 'vitest';
import { answer, choicesFor, type Choice, type PricedBid } from '../haggle.ts';
import { parseAmount, showExact } from '../money.ts';
import type { BidItem, Kind } from '../pricing.ts';
import { bidders, bidFrom, item, seeded } from './helpers.ts';

const core = () => item('core', 5, 900, 'Fix the login timeout');
const tests = () => item('tests', 3, 1_500, 'Add 3 tests');
const docs = () => item('docs', 1, 400, 'Update the README');
const cleanup = () => item('cleanup', 2, 500, 'Tidy session.ts');
const [cheap, middle, strong] = bidders.map((bidder) => bidder.model) as [string, string, string];

const bids: PricedBid[] = [
  bidFrom(0, [core(), tests(), docs()]),
  bidFrom(1, [core(), tests(), docs()]),
  bidFrom(2, [core(), tests(), cleanup()]),
];
const withoutCheap = bids.slice(1);
const asking = (bid: PricedBid) => choicesFor(bid, [])[0]!.quote.limit;
const kinds = (choice: Choice | null) => choice?.items.map((entry) => entry.kind);
const VALUE = { core: 0, tests: 10, docs: 3, cleanup: 1 };
const value = (items: BidItem[]) => items.reduce((sum, entry) => sum + VALUE[entry.kind], 0);

describe('an offer', () => {
  it('gets the whole bid at its asking price, and never pays more', () => {
    const price = asking(bids[1]!);
    expect(answer(price, bids, [], middle)).toMatchObject({ kind: 'full', choice: { model: middle, removed: [], quote: { limit: price } } });
    const over = answer(price * 3, bids, [], middle);
    expect(over.choice?.quote.limit).toBe(price);
    expect(over.line).toContain('more than I asked for');
    expect(over.line).toContain(showExact(price));
  });

  it('is compared with the limit, not with the likely range', () => {
    const { quote } = choicesFor(bids[1]!, [])[0]!;
    expect(quote.high).toBeLessThan(quote.limit);
    expect(answer(quote.high, bids, [], middle).kind).toBe('less');
    expect(answer(quote.limit - 1, bids, [], middle).kind).toBe('less');
  });

  it('keeps the most valuable work that fits: tests, then docs, then cleanup', () => {
    const { choice, line, kind } = answer(asking(bids[2]!) - 1, bids, [], strong);
    expect(kind).toBe('less');
    expect(kinds(choice)).toEqual(['core', 'tests']);
    expect(line).toBe(`I can keep it to ${showExact(choice!.quote.limit)} if I do less. I will fix the login timeout and add 3 tests. Left out: tidy session.ts.`);
  });

  it('goes to another model only when the chosen one cannot do it', () => {
    const { kind, choice, line } = answer(20_000, bids, [], strong);
    expect(kind).toBe('other');
    expect(choice?.model).toBe(cheap);
    expect(line).toContain("I would not finish the job for $0.02");
    expect(line).toContain(`DeepSeek Flash can, for ${showExact(choice!.quote.limit)} at most`);
  });

  it('names the lowest price and what it buys when nothing fits', () => {
    const { kind, choice, lowest, line } = answer(10_000, withoutCheap, [], strong);
    expect([kind, choice]).toEqual(['none', null]);
    expect(lowest?.model).toBe(middle);
    expect(kinds(lowest)).toEqual(['core']);
    expect(line).toContain(`The lowest price is from GPT-6.1 Terra. It is ${showExact(lowest!.quote.limit)}. That buys: fix the login timeout. Left out: add 3 tests and update the README.`);
    // That lowest price is a limit, and offering it works.
    expect(answer(lowest!.quote.limit, withoutCheap, [], middle).choice).toEqual(lowest);
  });

  it('shows real numbers under a cent, so the user can haggle over them', () => {
    const { lowest, line } = answer(1_500, bids, [], cheap);
    expect(line).toContain(`Can't do it for $0.0015. My lowest price is ${showExact(lowest!.quote.limit)}.`);
    expect(line).not.toContain('under');
  });

  it('does not say "not for $0.0021, my lowest price is $0.0021"', () => {
    const lowest = answer(1, bids, [], cheap).lowest!.quote.limit;
    const { line } = answer(lowest - 1, bids, [], cheap);
    const asked = showExact(lowest);
    if (showExact(lowest - 1) === asked) expect(line).toContain(`Can't do it for that. My lowest price is ${asked}. An offer of ${asked} is enough.`);
    expect(answer(parseAmount(asked)!, bids, [], cheap).choice).not.toBeNull();
  });
});

describe('locks', () => {
  it('keep every item of that kind, on every bid', () => {
    const { choice } = answer(asking(bids[1]!) - 1, bids, ['docs'], middle);
    expect(kinds(choice)).toEqual(['core', 'docs']);
  });

  it('rule out a bid that does not have that work at all', () => {
    // Only Claude offers cleanup, so nobody else can take this deal, however cheap they are.
    expect(answer(20_000, bids, ['cleanup'], strong)).toMatchObject({ kind: 'none', lowest: { model: strong } });
    const other = answer(1_000_000, bids, ['cleanup'], middle);
    expect(other).toMatchObject({ kind: 'other', choice: { model: strong } });
    // Money is not the reason, so the reply must not say "I can't do it for $1.00".
    expect(other.line).toContain('My bid has no cleanup item, and you locked that. Claude Sonnet can, for');
    expect(other.line).not.toContain('$1.00');
  });

  it('say so when no bid has that kind of item, whatever the offer is', () => {
    const noDocs = bids.map((bid) => ({ ...bid, items: bid.items.filter((entry) => entry.kind !== 'docs') }));
    for (const offer of [1, 50_000, 10_000_000]) {
      expect(answer(offer, noDocs, ['tests', 'docs'], middle)).toEqual({
        kind: 'none',
        choice: null,
        lowest: null,
        line: 'No bid has a docs item, so there is nothing to lock. Unlock docs, then make your offer again.',
      });
    }
    // Without that lock, the same offer gets a real answer.
    expect(answer(10_000_000, noDocs, ['tests'], middle).kind).toBe('full');
    const coreOnly = bids.map((bid) => ({ ...bid, items: [bid.items[0]!] }));
    expect(answer(1, coreOnly, ['tests', 'docs'], middle).line).toContain('No bid has a tests or docs item');
  });

  it('say so when each kind exists, but not in the same bid', () => {
    const { kind, line } = answer(1_000_000, bids, ['cleanup', 'docs'], middle);
    expect(kind).toBe('none');
    expect(line).toBe('No single bid has cleanup and docs items together. Unlock one of them, then make your offer again.');
  });
});

it('holds these rules for 400 random haggles', () => {
  const random = seeded(3);
  const optional: Kind[] = ['tests', 'docs', 'cleanup'];
  for (let run = 0; run < 400; run++) {
    const all = [0, 1, 2].map((index) =>
      bidFrom(index, [
        item('core', 1 + random(9), 50 + random(4_000), 'Core job'),
        ...Array.from({ length: random(6) }, (_, n) =>
          item(optional[random(3)]!, 1 + random(5), 50 + random(3_000), `Extra ${n}`)),
      ], 2_000 + random(100_000)));
    expect(all.flatMap((bid) => choicesFor(bid, [])).length).toBeLessThanOrEqual(96);
    const locked = optional.filter(() => random(4) === 0);
    const chosen = all[random(3)]!;

    let lastValue = -1;
    let lastOwn = false;
    const top = asking(chosen);
    for (const offer of [1, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2].map((share, i) => (i === 0 ? 1 : Math.ceil(top * share)))) {
      const { kind, choice, line } = answer(offer, all, locked, chosen.model);
      if (!choice) {
        expect(kind).toBe('none');
        expect(lastOwn).toBe(false); // More money never makes a deal go away.
        continue;
      }
      const bid = all.find((entry) => entry.model === choice.model)!;
      expect(choice.quote.limit).toBeLessThanOrEqual(offer);
      // The core item is always there, and locked items are never removed.
      expect(choice.items.filter((entry) => entry.kind === 'core').length).toBe(1);
      for (const kindLocked of locked) expect(choice.items.some((entry) => entry.kind === kindLocked)).toBe(true);
      expect(choice.removed.some((entry) => locked.includes(entry.kind))).toBe(false);
      expect([...choice.items, ...choice.removed].map((entry) => entry.id).sort()).toEqual(bid.items.map((entry) => entry.id).sort());
      // Whatever was removed is named, and nothing is hidden.
      for (const entry of choice.removed) expect(line.split('Left out:')[1]).toContain(entry.title.toLowerCase());
      expect(line).toContain(showExact(choice.quote.limit));
      // A higher offer never gets a smaller scope from the same model.
      const own = choice.model === chosen.model;
      if (own) {
        expect(value(choice.items)).toBeGreaterThanOrEqual(lastValue);
        lastValue = value(choice.items);
      } else expect(lastOwn).toBe(false);
      lastOwn = own;
    }
  }
});
