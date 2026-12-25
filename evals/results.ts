import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PricedBid } from '../packages/core/haggle.ts';
import type { Micros } from '../packages/core/money.ts';
import type { Kind, ModelPrices, Quote } from '../packages/core/pricing.ts';
import type { Brief } from '../packages/server/scout.ts';

export const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ROOT = path.resolve(import.meta.dirname, '..');

export const MODES = ['full', 'haggled', 'cheapest'] as const;
export type Mode = (typeof MODES)[number];

/** Scouting and bids for one task. All three modes use the same ones. */
export type TaskQuote = {
  /** Who scouted, at which prices. Each bid has its own prices in it. */
  scout: { model: string; prices: ModelPrices } | null;
  brief: Brief | null;
  /** The agent's first message. null when the scout sent no brief. */
  message: string | null;
  /** The scout is done, with or without a brief. */
  scouted: boolean;
  bids: PricedBid[];
  /** Bidders that gave no bid that we can use. */
  noBid: Array<{ model: string; name: string; why: string }>;
  spent: Micros;
};

export type EvalRun = {
  model: string;
  name: string;
  /** What was agreed, with what the agent said about it at the end. */
  items: Array<{ title: string; kind: Kind; status: string }>;
  dropped: Array<{ title: string; kind: Kind }>;
  quote: Quote;
  /** What the deal was priced with, and the most that a provider could charge. Trillionths of a dollar per token. */
  prices: ModelPrices;
  spent: Micros;
  steps: number;
  /** null: the agent called finish. Otherwise why it ended early. */
  endedEarly: string | null;
  wrapUp: boolean;
  misses: number;
  /** The repo's own tests: null when they could not run. */
  own: { before: boolean | null; after: boolean | null };
  hidden: { passed: number; total: number; failed: string[]; error?: string };
  passed: boolean;
  tools: Record<string, number>;
  seconds: number;
  patch: string;
  /** Haggling had nothing to drop, so this is the result of the full deal. It was not paid for twice. */
  sameAsFull?: true;
};
/** There was no deal, so there is nothing to test. It counts as not passed. */
export type NoDeal = { noDeal: string; passed: false };

export type OpenRun = { job: string; spent: Micros; reserved: Micros };

export type Results = {
  /** Free models at test prices. Never used for the README. */
  dev: boolean;
  startedAt: string;
  finishedAt: string | null;
  /** The code, prompts and tasks that these results belong to. */
  code: string;
  commit: string;
  /** The tasks this run is about. The README needs all 20. */
  tasks: string[];
  /** Why the results before this one do not count any more. */
  replaces: { file: string; done: number; why: string } | null;
  quotes: Record<string, TaskQuote>;
  runs: Record<string, EvalRun | NoDeal>;
  /** Work that was started and is not finished. The money is spent, so it counts. */
  open: Record<string, OpenRun>;
  /** Money for work that could not be used, for example a scout that was cut off. */
  lost: Micros;
  /** What OpenRouter had charged this key, in dollars. */
  usage: { before: number | null; after: number | null };
};

export const runKey = (task: string, mode: Mode) => `${task} ${mode}`;
export const isDeal = (run: EvalRun | NoDeal | undefined): run is EvalRun => run !== undefined && !('noDeal' in run);

/** Every micro-dollar that these results have cost, finished or not. */
export function paidFor(results: Results): Micros {
  const sum = (amounts: Micros[]) => amounts.reduce((total, amount) => total + amount, 0);
  return results.lost
    + sum(Object.values(results.quotes).map((quote) => quote.spent))
    + sum(Object.values(results.runs).map((run) => (isDeal(run) && !run.sameAsFull ? run.spent : 0)))
    + sum(Object.values(results.open).map((run) => run.spent + run.reserved));
}

export const isComplete = (results: Results) =>
  results.tasks.every((task) => MODES.every((mode) => results.runs[runKey(task, mode)] !== undefined));

/** One file per run of the evals. Every change is saved at once, so a crash loses nothing that was paid for. */
export class ResultsFile {
  readonly file: string;
  readonly data: Results;

  constructor(file: string, data: Results) {
    this.file = file;
    this.data = data;
  }

  /** Written next to the real file and then renamed, so a crash cannot leave half a file. */
  save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, `${JSON.stringify(this.data, null, 1)}\n`);
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
}

const NAME = /^(run|dev)-(\d+)\.json$/;

/** All results of one sort, oldest first. */
export function loadResults(dir: string, dev: boolean): ResultsFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .flatMap((name) => { const match = NAME.exec(name); return match && (match[1] === 'dev') === dev ? [{ name, number: Number(match[2]) }] : []; })
    .sort((a, b) => a.number - b.number)
    .map(({ name }) => new ResultsFile(path.join(dir, name), JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Results));
}

export const nextFile = (dir: string, dev: boolean) => path.join(dir, `${dev ? 'dev' : 'run'}-${loadResults(dir, dev).length + 1}.json`);

/** Everything that can change a result. Tests cannot. */
const COUNTS = ['packages/core', 'packages/server', 'evals/tasks', 'evals/tasks.ts', 'evals/run.ts', 'models.json', ':!*/test/*'];

/** A fingerprint of the code and the tasks, and if all of it is committed. */
export function codeNow(): { code: string; commit: string; clean: boolean } {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return {
    code: createHash('sha256').update(git('ls-files', '-s', '--', ...COUNTS)).digest('hex').slice(0, 16),
    commit: git('rev-parse', '--short', 'HEAD').trim(),
    clean: git('status', '--porcelain', '--', ...COUNTS).trim() === '',
  };
}

/** Holds back the worst case of everything that is under way, so the total can never pass the limit. */
export class Budget {
  readonly limit: Micros;
  spent: Micros;
  #held = 0;
  #waiting: Array<() => void> = [];

  constructor(limit: Micros, spent: Micros) {
    this.limit = limit;
    this.spent = spent;
  }

  /** Waits while other work may still give money back. false: there is not enough, or everything is stopping. */
  async hold(amount: Micros, signal?: AbortSignal): Promise<boolean> {
    while (this.spent + this.#held + amount > this.limit) {
      if (this.#held === 0 || signal?.aborted) return false;
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    if (signal?.aborted) return false;
    this.#held += amount;
    return true;
  }

  settle(held: Micros, spent: Micros): void {
    this.#held -= held;
    this.spent += spent;
    for (const wake of this.#waiting.splice(0)) wake();
  }
}
