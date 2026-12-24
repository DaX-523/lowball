import { AsyncCache } from './cache.ts';

export type Provider = (from: string, to: string) => Promise<number>;

const TEN_MINUTES = 10 * 60_000;

export class RateService {
  readonly #provider: Provider;
  readonly #cache: AsyncCache<number>;

  constructor(provider: Provider, now: () => number = Date.now) {
    this.#provider = provider;
    this.#cache = new AsyncCache(TEN_MINUTES, now);
  }

  async convert(cents: number, from: string, to: string): Promise<number> {
    if (from === to) return cents;
    const rate = await this.#cache.get(`${from}/${to}`, () => this.#provider(from, to));
    return Math.round(cents * rate);
  }
}
