type Entry<T> = { value: Promise<T>; expires: number };

/** Remembers the results of slow loads for a while. */
export class AsyncCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #keepMs: number;
  readonly #now: () => number;

  constructor(keepMs: number, now: () => number = Date.now) {
    this.#keepMs = keepMs;
    this.#now = now;
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.#entries.get(key);
    if (entry && entry.expires > this.#now()) return entry.value;
    const value = load();
    this.#entries.set(key, { value, expires: this.#now() + this.#keepMs });
    return value;
  }
}
