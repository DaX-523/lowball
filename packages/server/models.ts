import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';
import type { Voice } from '@lowball/core/haggle.ts';
import type { ModelPrices } from '@lowball/core/pricing.ts';
import models from '../../models.json' with { type: 'json' };
import { honestStatus } from './agent/call.ts';
import type { SharedWallet } from './meter.ts';
import type { PriceBook } from './prices.ts';
import type { Wallet } from './wallet.ts';

/** A model that can do work, with the prices our code charges for it. */
export type Worker = {
  model: string;
  /** The model whose price it is. The same as `model`, except in dev mode. */
  standsFor: string;
  name: string;
  prices: ModelPrices;
  /** Dev mode: a free model that is charged at the prices of the paid model it stands in for. */
  free: boolean;
};
export type Bidder = Worker & { voice: Voice };

export type Lineup = {
  scout: Worker;
  bidders: Bidder[];
  /** Why a bidder from models.json is not taking part. */
  missing: string[];
};

type Role = { model: string; name: string; dev: { model: string; name: string } };

/** Who takes part, checked against the price list. Without a scout, or without any bidder, there is no job. */
export function lineUp(book: PriceBook, dev: boolean): Lineup {
  const find = (role: Role): Worker | string => {
    const prices = book.pricesOf(role.model);
    if (!prices) return `${role.model} has no price or cannot use tools`;
    if (!dev) return { model: role.model, standsFor: role.model, name: role.name, prices, free: false };
    const own = book.pricesOf(role.dev.model);
    if (!own) return `${role.dev.model} is not on OpenRouter's list any more, or cannot use tools`;
    if (own.input > 0 || own.output > 0) return `${role.dev.model} is not free any more`;
    return { model: role.dev.model, standsFor: role.model, name: `${role.dev.name} (for ${role.name})`, prices, free: true };
  };

  const scout = find(models.scout);
  if (typeof scout === 'string') throw new Error(`No scout: ${scout}. Change it in models.json.`);
  const bidders: Bidder[] = [];
  const missing: string[] = [];
  for (const role of models.bidders) {
    const worker = find(role);
    if (typeof worker === 'string') missing.push(worker);
    else bidders.push({ ...worker, voice: role.voice as Voice });
  }
  if (bidders.length === 0) throw new Error(`No bidders: ${missing.join('; ')}. Change them in models.json.`);
  return { scout, bidders, missing };
}

/** One paid model for everything: it scouts, sends the only bid and does the work. */
export function lineUpOne(book: PriceBook, id: string): Lineup {
  const prices = book.pricesOf(id);
  if (!prices) throw new Error(`${id} has no price or cannot use tools.`);
  const known = models.bidders.find((role) => role.model === id);
  const worker: Worker = { model: id, standsFor: id, name: known?.name ?? id, prices, free: false };
  return { scout: worker, bidders: [{ ...worker, voice: (known?.voice ?? 'plain') as Voice }], missing: [] };
}

/** `wallet` goes with the model, so whoever opens a paid model also gets the limit that belongs to it. */
export type OpenModel = { model: LanguageModel; cacheMarkers: boolean; free: boolean; wallet: SharedWallet | undefined };
export type Connection = {
  apiKey: string;
  fetch?: typeof globalThis.fetch | undefined;
  /** The limit for all jobs together. The app always sets it. The evals have their own, EVAL_LIMIT_USD. */
  wallet?: Wallet | undefined;
};

export function openModel(worker: Pick<Worker, 'model' | 'prices' | 'free'>, connection: Connection): OpenModel {
  // Looked up at every call, so that a test can put another fetch in its place.
  const fetch = connection.fetch ?? ((...args: Parameters<typeof globalThis.fetch>) => globalThis.fetch(...args));
  const openrouter = createOpenRouter({ apiKey: connection.apiKey, fetch: honestStatus(fetch) });
  // OpenRouter can pick another provider for each call. This keeps it to the prices of the deal.
  const perMillion = (picos: number) => (worker.free ? 0 : picos / 1_000_000);
  return {
    // Reasoning has to be set here. The provider ignores the SDK's own `reasoning` option.
    model: openrouter(worker.model, {
      reasoning: { effort: 'low' },
      usage: { include: true },
      // Some providers also charge a fee for each request. The meter does not know it, so nobody may.
      provider: { max_price: { prompt: perMillion(worker.prices.input), completion: perMillion(worker.prices.output), request: 0 } },
    }),
    cacheMarkers: worker.model.startsWith('anthropic/'),
    free: worker.free,
    // Free models have test prices, so nothing real is spent.
    wallet: worker.free ? undefined : connection.wallet,
  };
}
