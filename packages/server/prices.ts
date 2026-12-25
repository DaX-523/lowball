import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import { readPrices, type ModelPrices } from '@lowball/core/pricing.ts';
import snapshotFile from '../../prices.snapshot.json' with { type: 'json' };
import { defaultHome } from './workspace.ts';

export const PRICE_URL = 'https://openrouter.ai/api/v1/models';
const MAX_AGE = 24 * 60 * 60_000;
const TIMEOUT = 10_000;

const Model = z.object({
  id: z.string(),
  context_length: z.number().nullish(),
  supported_parameters: z.array(z.string()),
  pricing: z.looseObject({ overrides: z.array(z.looseObject({})).optional() }),
});
type Model = z.infer<typeof Model>;
const ModelList = z.object({ data: z.array(z.unknown()), links: z.object({ next: z.string().nullish() }).nullish() });
const Saved = z.object({ savedAt: z.iso.datetime(), data: z.array(Model).min(1) });
type Saved = z.infer<typeof Saved>;

export type PriceBook = {
  /** live: just loaded. cache: loaded earlier. snapshot: the copy in this repo. */
  source: 'live' | 'cache' | 'snapshot';
  savedAt: Date;
  /** true when the prices are older than 24 hours because the live list could not be loaded. */
  old: boolean;
  /** null means the model cannot bid: it is not on the list, has no price or cannot use tools. */
  pricesOf(id: string): ModelPrices | null;
};

export type PriceOptions = {
  /** Ask for today's list even if there is a saved copy. The copy is then only for when the list cannot be loaded. */
  fresh?: boolean;
  home?: string; now?: () => number;
  fetch?: typeof globalThis.fetch;
};

/**
 * The prices to quote with. A new job asks for fresh ones: the cheapest provider of a model can
 * change its price within a day, and then nobody takes our old one. In order: a saved copy under 24 hours old, the live list, and then
 * the newest of the old copy and the snapshot. It never fails: the snapshot is always there.
 */
export async function loadPrices(options: PriceOptions = {}): Promise<PriceBook> {
  const { fresh = false, home = defaultHome(), now = Date.now, fetch = globalThis.fetch } = options;
  const file = path.join(home, 'prices.json');

  const cached = await readCache(file);
  // A date in the future means the clock was wrong at some point, so its age is unknown.
  const age = cached ? now() - Date.parse(cached.savedAt) : Infinity;
  const recent = cached && age >= 0 && age < MAX_AGE;
  if (recent && !fresh) return book('cache', cached, false);

  const live = await download(fetch).catch(() => null);
  if (live) {
    const saved = { savedAt: new Date(now()).toISOString(), data: live };
    await writeCache(file, saved).catch(() => {}); // Without a cache, the next job just loads it again.
    return book('live', saved, false);
  }

  const snapshot = Saved.parse(snapshotFile);
  const useCache = cached && age >= 0 && cached.savedAt > snapshot.savedAt;
  return useCache ? book('cache', cached, !recent) : book('snapshot', snapshot, now() - Date.parse(snapshot.savedAt) >= MAX_AGE);
}

function book(source: PriceBook['source'], saved: Saved, old: boolean): PriceBook {
  const models = new Map(saved.data.map((model) => [model.id, model]));
  return {
    source,
    savedAt: new Date(saved.savedAt),
    old,
    pricesOf(id) {
      const model = models.get(id);
      return model ? readPrices(model) : null;
    },
  };
}

/** Throws if the list cannot be used as a whole. One odd entry is left out, so only that model cannot bid. */
async function download(fetch: typeof globalThis.fetch): Promise<Model[]> {
  const response = await fetch(PRICE_URL, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { data, links } = ModelList.parse(await response.json());
  // Today the whole list comes at once. On half a list, a missing model would look like it is gone.
  if (links?.next) throw new Error('The list has more than one page');
  const models = data.flatMap((entry) => Model.safeParse(entry).data ?? []);
  if (models.length === 0) throw new Error('The list has no models');
  return models;
}

async function readCache(file: string): Promise<Saved | null> {
  try {
    return Saved.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return null; // Missing, or broken. Either way it is loaded again.
  }
}

/** Written next to the real file and then renamed, so a crash cannot leave half a price list. */
async function writeCache(file: string, saved: Saved): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  await fs.writeFile(draft, JSON.stringify(saved));
  await fs.rename(draft, file);
}
