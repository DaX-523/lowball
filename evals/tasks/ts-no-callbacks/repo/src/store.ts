export type Callback<T> = (error: Error | null, value?: T) => void;

/** The store of the platform team. A key that does not exist gives undefined, not an error. */
export interface Store {
  get(key: string, done: Callback<unknown>): void;
  log(line: string): void;
}
