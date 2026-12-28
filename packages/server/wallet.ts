import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import * as path from 'node:path';
import { parseAmount, showExact, type Micros } from '@lowball/core/money.ts';

/** What may happen in any 24 hours, on this computer, over all jobs together. */
export type Limits = { jobs: number; money: Micros };
/** Strict on purpose: one job or two, and a sum that nobody misses. Raise them in .env. */
export const DEFAULT_LIMITS: Limits = { jobs: 2, money: 500_000 };
const DAY = 24 * 60 * 60_000;
const KEEP = 30 * DAY;

export type WalletStatus = {
  jobs: number;
  jobsLeft: number;
  /** When the next job can start. null if one can start now. */
  nextJobAt: number | null;
  money: Micros;
  moneyLeft: Micros;
};

/** Today's limit is reached. The message is for the user, and nothing is broken. */
export class LimitReached extends Error {}

export function limitsFrom(env: Record<string, string | undefined>): Limits {
  const { LOWBALL_JOBS_A_DAY: jobs, LOWBALL_DAY_LIMIT: money } = env;
  const amount = money ? parseAmount(money) : DEFAULT_LIMITS.money;
  if (jobs && !/^[1-9]\d{0,2}$/.test(jobs)) throw new Error(`LOWBALL_JOBS_A_DAY is "${jobs}". Use a whole number from 1 to 999.`);
  if (!amount) throw new Error(`LOWBALL_DAY_LIMIT is "${money}", and that is not an amount. Try LOWBALL_DAY_LIMIT=0.50`);
  return { jobs: jobs ? Number(jobs) : DEFAULT_LIMITS.jobs, money: amount };
}

/**
 * The last guard in front of the user's money. The meter of a deal stops one job. This stops all of
 * them together: many jobs, a leaked link, a restart in a loop, or a mistake in our own code.
 *
 * Every paid call is written down before it goes out, at the most it can cost, and corrected when
 * the real cost is known. A crash in between leaves the full amount standing. It is one file for the
 * web server and the command line, so neither can get around the other.
 */
export class Wallet {
  readonly limits: Limits;
  readonly #db: Database.Database;
  readonly #now: () => number;

  constructor(home: string, limits: Limits, now: () => number = Date.now) {
    this.limits = limits;
    this.#now = now;
    mkdirSync(home, { recursive: true });
    this.#db = new Database(path.join(home, 'spending.db'), { timeout: 5_000 });
    this.#db.pragma('journal_mode = WAL');
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, amount INTEGER NOT NULL) STRICT;`);
    const old = this.#now() - KEEP;
    this.#db.prepare('DELETE FROM jobs WHERE at < ?').run(old);
    this.#db.prepare('DELETE FROM calls WHERE at < ?').run(old);
  }

  close(): void {
    this.#db.close();
  }

  status(): WalletStatus {
    const { jobs, money } = this.limits;
    const started = this.#started();
    const jobsLeft = Math.max(0, jobs - started.length);
    return {
      jobs, jobsLeft, money, moneyLeft: Math.max(0, money - this.#spent()),
      // When enough of the last ones are a day old. If the limit was lowered, that takes more than one.
      nextJobAt: jobsLeft > 0 ? null : started[started.length - jobs]! + DAY,
    };
  }

  /** Counts a job, or throws. Returns how to take it back, for a job that could not begin. */
  startJob(): () => void {
    const id = this.#atomic(() => {
      const { jobs, jobsLeft, nextJobAt, money, moneyLeft } = this.status();
      if (jobsLeft === 0) {
        throw new LimitReached(`You can start ${jobs} paid ${jobs === 1 ? 'job' : 'jobs'} in 24 hours, and that is used up. The next one can start on ${when(nextJobAt!)}. To change this, set LOWBALL_JOBS_A_DAY in .env.`);
      }
      if (moneyLeft === 0) throw new LimitReached(this.#noMoney(money));
      return this.#db.prepare('INSERT INTO jobs (at) VALUES (?)').run(this.#now()).lastInsertRowid;
    });
    return () => void this.#db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
  }

  /** Sets money aside for one call. null means that the call must not go out. */
  hold(amount: Micros): number | null {
    return this.#atomic(() => {
      if (this.#spent() + amount > this.limits.money) return null;
      return Number(this.#db.prepare('INSERT INTO calls (at, amount) VALUES (?, ?)').run(this.#now(), amount).lastInsertRowid);
    });
  }

  /** Swaps what was set aside for what the call did cost. */
  settle(hold: number, amount: Micros): void {
    this.#db.prepare('UPDATE calls SET amount = ? WHERE id = ?').run(amount, hold);
  }

  /** For a deal or more money: null if the wallet can pay all of it, or else why not. */
  cannotPay(amount: Micros): string | null {
    const { money, moneyLeft } = this.status();
    if (amount <= moneyLeft) return null;
    return `This can cost up to ${showExact(amount)}, and only ${showExact(moneyLeft)} is left of your limit of ${showExact(money)} for 24 hours. Take less, wait, or raise LOWBALL_DAY_LIMIT in .env.`;
  }

  /** Said when a call was refused. */
  whyStopped(): string {
    return this.#noMoney(this.limits.money);
  }

  #noMoney(money: Micros): string {
    return `The next call could cross your limit of ${showExact(money)} for 24 hours, so nothing more was sent. Try again later, or raise LOWBALL_DAY_LIMIT in .env.`;
  }

  /** Oldest first. */
  #started(): number[] {
    return this.#db.prepare('SELECT at FROM jobs WHERE at > ? ORDER BY at').pluck().all(this.#now() - DAY) as number[];
  }

  #spent(): Micros {
    return this.#db.prepare('SELECT coalesce(sum(amount), 0) FROM calls WHERE at > ?').pluck().get(this.#now() - DAY) as number;
  }

  /** Two processes must not both see the same money as free. */
  #atomic<T>(work: () => T): T {
    return this.#db.transaction(work).immediate();
  }
}

const when = (at: number) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
