import Database from 'better-sqlite3';
import { and, asc, desc, eq, gt, max } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mkdirSync } from 'node:fs';
import * as path from 'node:path';
import { JobEvent, type JobState, type NumberedEvent } from '@lowball/core/events.ts';
import type { Micros } from '@lowball/core/money.ts';
import type { BidResult } from './bids.ts';
import type { Deal, Progress } from './jobs.ts';
import type { Brief } from './scout.ts';

/** What the server needs to carry on with a job. The screen never sees this. */
export type SavedJob = {
  dev: boolean;
  /** The branch the user was on when the job started. */
  branch: string | null;
  brief: Brief | null;
  /** The agent's first message. */
  task: string | null;
  /** The size of all likely files. Older jobs do not have it. */
  fileBytes?: number;
  bids: BidResult['bids'];
  deal: Deal | null;
};
export type Money = { spent: Micros; reserved: Micros; limit: Micros };

const jobs = sqliteTable('jobs', {
  id: text().primaryKey(),
  repo: text().notNull(),
  job: text().notNull(),
  state: text().$type<JobState>().notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  quoteCost: integer('quote_cost').notNull(),
  saved: text({ mode: 'json' }).$type<SavedJob>().notNull(),
  /** Apart from `progress`, because it changes before and after every call. */
  money: text({ mode: 'json' }).$type<Money>(),
  progress: text({ mode: 'json' }).$type<Progress>(),
});

const events = sqliteTable('events', {
  jobId: text('job_id').notNull(),
  seq: integer().notNull(),
  at: integer().notNull(),
  event: text({ mode: 'json' }).$type<JobEvent>().notNull(),
}, (table) => [primaryKey({ columns: [table.jobId, table.seq] })]);

const TABLES = `
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, repo TEXT NOT NULL, job TEXT NOT NULL, state TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, quote_cost INTEGER NOT NULL,
    saved TEXT NOT NULL, money TEXT, progress TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS events (
    job_id TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL,
    PRIMARY KEY (job_id, seq)
  ) STRICT, WITHOUT ROWID;`;

export type JobRow = typeof jobs.$inferSelect;
type Change = Partial<Pick<JobRow, 'quoteCost' | 'money' | 'progress'>> & { saved?: Partial<SavedJob> };

/** Every change is on disk before anybody hears about it, so a restart cannot lose what the screen has shown. */
export class Store {
  readonly #sqlite: Database.Database;
  readonly #lock: Database.Database;
  readonly #db;

  constructor(home: string) {
    mkdirSync(home, { recursive: true });
    // Two servers would each think that the other one's jobs were cut off. The system drops this
    // lock when the process ends, even after a crash.
    this.#lock = new Database(path.join(home, 'server.lock'), { timeout: 0 });
    try {
      this.#lock.exec('BEGIN EXCLUSIVE');
    } catch {
      throw new Error('Lowball is already running. Use the link that it printed, or stop it first.');
    }
    this.#sqlite = new Database(path.join(home, 'lowball.db'));
    this.#sqlite.pragma('journal_mode = WAL');
    this.#sqlite.exec(TABLES);
    this.#db = drizzle({ client: this.#sqlite });
  }

  close(): void {
    this.#sqlite.close();
    this.#lock.close();
  }

  create(row: Pick<JobRow, 'id' | 'repo' | 'job' | 'saved'>): void {
    const now = Date.now();
    this.#db.insert(jobs).values({ ...row, state: 'draft', createdAt: now, updatedAt: now, quoteCost: 0 }).run();
  }

  job(id: string): JobRow | undefined {
    return this.#db.select().from(jobs).where(eq(jobs.id, id)).get();
  }

  list(): JobRow[] {
    return this.#db.select().from(jobs).orderBy(desc(jobs.createdAt)).limit(50).all();
  }

  /** The jobs of an earlier run of the server that had not come to an end. */
  open(): JobRow[] {
    const over = new Set<JobState>(['applied', 'cancelled', 'failed']);
    return this.#db.select().from(jobs).all().filter((job) => !over.has(job.state));
  }

  update(id: string, { saved, ...change }: Change): void {
    const merged = saved && { saved: { ...this.job(id)!.saved, ...saved } };
    this.#db.update(jobs).set({ ...change, ...merged, updatedAt: Date.now() }).where(eq(jobs.id, id)).run();
  }

  /** Saves events together with the changes that belong to them: all or nothing. */
  append(id: string, added: JobEvent[], change?: Change): NumberedEvent[] {
    return this.#sqlite.transaction(() => {
      let seq = this.#db.select({ last: max(events.seq) }).from(events).where(eq(events.jobId, id)).get()?.last ?? 0;
      const at = Date.now();
      const numbered = added.map((event) => ({ seq: ++seq, at, event: JobEvent.parse(event) }));
      for (const entry of numbered) this.#db.insert(events).values({ jobId: id, ...entry }).run();
      const state = added.findLast((event) => event.type === 'state')?.state;
      if (state) this.#db.update(jobs).set({ state }).where(eq(jobs.id, id)).run();
      this.update(id, change ?? {});
      return numbered;
    })();
  }

  events(id: string, after = 0): NumberedEvent[] {
    return this.#db.select({ seq: events.seq, at: events.at, event: events.event }).from(events)
      .where(and(eq(events.jobId, id), gt(events.seq, after))).orderBy(asc(events.seq)).all();
  }
}
