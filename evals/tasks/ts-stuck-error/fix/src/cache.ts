type Entry<T> = { value: Promise<T>; expires: number };

/** Remembers the results of slow loads for a while. A load that fails is forgotten at once. */
export class AsyncCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #keepMs: number;
  readonly #now: () => number;

  constructor(keepMs: number, now: () => number = Date.now) {
    this.#keepMs = keepMs;
    this.#now = now;
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const found = this.#entries.get(key);
    if (found && found.expires > this.#now()) return found.value;
    const entry: Entry<T> = { value: load(), expires: this.#now() + this.#keepMs };
    this.#entries.set(key, entry);
    entry.value.catch(() => {
      // A slow load can fail after a newer one has taken its place. Leave the newer one alone.
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    });
    return entry.value;
  }
}
