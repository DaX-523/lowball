import models from '../../../models.json' with { type: 'json' };
import snapshot from '../../../prices.snapshot.json' with { type: 'json' };
import type { PricedBid } from '../haggle.ts';
import { DEFAULT_CALIBRATION, readPrices, type BidItem, type Kind, type ModelPrices } from '../pricing.ts';

export function pricesOf(id: string): ModelPrices {
  const prices = readPrices(snapshot.data.find((model) => model.id === id)!);
  if (!prices) throw new Error(`${id} has no price`);
  return prices;
}

/** The three bidders, with the real prices from the snapshot. */
export const bidders = [
  { model: models.bidders.cheap, name: 'DeepSeek Flash', voice: 'brisk' as const },
  { model: models.bidders.middle, name: 'GPT-6.1 Terra', voice: 'plain' as const },
  { model: models.bidders.strong, name: 'Claude Sonnet', voice: 'careful' as const },
].map((bidder) => ({ ...bidder, prices: pricesOf(bidder.model) }));

let nextId = 0;
export const item = (kind: Kind, steps: number, outputTokens = 500, title = `${kind} work`): BidItem => ({
  id: `item-${++nextId}`, kind, steps, outputTokens, title,
});

export const bidFrom = (index: number, items: BidItem[], startBytes = 24_000): PricedBid => ({
  ...bidders[index]!, items, startBytes, calibration: DEFAULT_CALIBRATION,
});

/** Random numbers that are the same on every run, so a failure can be repeated. */
export function seeded(seed: number): (max: number) => number {
  let state = seed;
  return (max) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    let mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    mixed ^= mixed >>> 15;
    return (mixed >>> 0) % max;
  };
}
