import type { JobEvent, JobState, NumberedEvent, TestReport } from '@lowball/core/events.ts';
import { answer, MAX_OFFERS, type Choice } from '@lowball/core/haggle.ts';
import { showExact, type Micros } from '@lowball/core/money.ts';
import { LIKELY_BYTES, price, type Kind } from '@lowball/core/pricing.ts';
import type { LoopEvent } from './agent/loop.ts';
import { collectBids, plannedBidCost, QUOTE_LIMIT } from './bids.ts';
import { loadCalibration } from './calibration.ts';
import type { JobRow, Store } from './db.ts';
import {
  firstMessage, installPackages, makeDeal, prepareJob, reopenJob, undoJob, workOnDeal,
  type Deal, type JobResult, type PauseChoice, type Prepared, type TestRun,
} from './jobs.ts';
import { lineUp, lineUpOne, openModel, type Connection, type Lineup } from './models.ts';
import { freeRequests, type FreeRequests } from './openrouter.ts';
import { loadPrices } from './prices.ts';
import { makeReceipt } from './receipt.ts';
import { connectDocker, removeContainers, Sandbox } from './sandbox.ts';
import { scout, type Brief, type ScoutResult } from './scout.ts';
import { printable } from './text.ts';
import type { WalletStatus } from './wallet.ts';
import { applyPatch, savePatch, type Change } from './workspace.ts';

/** The message is for the user, and nothing is broken. */
export class NotNow extends Error {}

/** More than this is not useful on a screen. What the user applies is never cut. */
const SHOWN_PATCH = 300_000;
const SHOWN_OUTPUT = 2_000;

type Live = {
  /** Stop: nothing new starts, but a model call may finish. */
  pause: AbortController;
  /** Stop now: ends that call too. */
  now: AbortController;
  done: Promise<void>;
};
type Listener = (event: NumberedEvent) => void;

export type RunnerOptions = {
  store: Store;
  connection: Connection;
  dev: boolean;
  home: string;
  retryDelayMs?: number | undefined;
  /** One paid model does everything: it scouts, sends the only bid and does the work. */
  onlyModel?: string | undefined;
  /** The most that one job may cost: scouting, bids and work together. */
  cap?: Micros | undefined;
};

export type Choose = { do: 'add'; amount: Micros } | { do: 'again' } | { do: 'keep' } | { do: 'undo' };

/**
 * Moves jobs from one state to the next. Each step starts from what is saved, and saves what it did
 * before anybody hears about it. So a job can go on after a pause, a reload or a restart.
 */
export class Runner {
  readonly #options: RunnerOptions;
  readonly #live = new Map<string, Live>();
  readonly #listeners = new Map<string, Set<Listener>>();
  /** Jobs with a click that is still being worked on. */
  readonly #busy = new Set<string>();
  /** A scout that was too busy can go on where it was, but only while the server runs. */
  readonly #scouts = new Map<string, ScoutResult['result']>();

  constructor(options: RunnerOptions) {
    this.#options = options;
  }

  // -------------------------------------------------------------- events

  #append(id: string, events: JobEvent[], change?: Parameters<Store['append']>[2]): void {
    const saved = this.#options.store.append(id, events, change);
    for (const listener of this.#listeners.get(id) ?? []) for (const event of saved) listener(event);
  }

  /** Everything after the number that the client saw last, and then every new event. Returns how to stop. */
  listen(id: string, after: number, listener: Listener): () => void {
    this.#need(id);
    for (const event of this.#options.store.events(id, after)) listener(event);
    const all = this.#listeners.get(id) ?? new Set();
    this.#listeners.set(id, all.add(listener));
    return () => all.delete(listener);
  }

  // -------------------------------------------------------------- what the user can do

  async setup(): Promise<{ testPrices: boolean; models: Array<{ name: string; role: 'scout' | 'bidder' }>; notes: string[]; free: FreeRequests | null; limits: WalletStatus | null }> {
    const { dev, connection } = this.#options;
    const { lineup, notes } = await this.#lineup();
    return {
      testPrices: dev,
      models: [{ name: lineup.scout.name, role: 'scout' }, ...lineup.bidders.map(({ name }) => ({ name, role: 'bidder' as const }))],
      notes,
      free: dev ? await freeRequests(connection) : null,
      limits: dev ? null : connection.wallet?.status() ?? null,
    };
  }

  /** Returns as soon as the job has its own copy of the repo. Scouting goes on by itself. */
  async create({ repo, job }: { repo: string; job: string }): Promise<string> {
    const { store, dev, home, connection } = this.#options;
    const { lineup } = await this.#lineup();
    // Counted before anything else happens, so ten clicks at once are ten jobs. Free models cost nothing.
    const takeBack = dev ? undefined : connection.wallet?.startJob();
    const prepared = await prepareJob(repo, { home }).catch((error: unknown) => {
      takeBack?.();
      throw error;
    });
    const { ws } = prepared;
    const info = prepared.info!;
    store.create({ id: ws.id, repo: ws.repo, job, saved: { dev, branch: info.branch, brief: null, task: null, bids: [], deal: null } });
    this.#append(ws.id, [
      { type: 'job', job, repo: info.name, branch: info.branch, testPrices: dev, bidders: lineup.bidders.map(({ model, name }) => ({ model, name })) },
      ...(info.dirty ? [{ type: 'note', text: 'This repo has uncommitted changes. The job starts from the last commit, without them.' } as const] : []),
      ...(ws.hidden.length > 0 ? [{ type: 'note', text: `Hidden from the models: ${ws.hidden.join(', ')}` } as const] : []),
      { type: 'state', state: 'scouting' },
    ]);
    this.#start(ws.id, (live) => this.#quote(ws.id, live, prepared));
    return ws.id;
  }

  /** Answered by code, so there is no waiting and nothing to pay. */
  offer(id: string, { model, amount, locked }: { model: string; amount: Micros; locked: Kind[] }): void {
    const { saved } = this.#need(id, 'haggling');
    const made = this.#options.store.events(id).filter(({ event }) => event.type === 'offer').length;
    if (made >= MAX_OFFERS) throw new NotNow(`You have made your ${MAX_OFFERS} offers. Take a deal, or cancel the job.`);
    if (!saved.bids.some((bid) => bid.model === model)) throw new NotNow('That model has no bid.');
    const { kind, choice, lowest, line } = answer(amount, saved.bids, locked, model);
    this.#append(id, [{ type: 'offer', model, amount, locked }, { type: 'counter', kind, choice, lowest, line }]);
  }

  /** A whole bid by its model, or the answer to the user's first, second or third offer. Prices are frozen, so all of them still stand. */
  take(id: string, what: { model: string } | { counter: number }): void {
    const { saved, quoteCost } = this.#need(id, 'haggling');
    let choice: Choice | null | undefined;
    if ('counter' in what) {
      choice = this.#options.store.events(id).flatMap(({ event }) => (event.type === 'counter' ? [event.choice] : []))[what.counter - 1];
    } else {
      const bid = saved.bids.find((entry) => entry.model === what.model);
      choice = bid && { model: bid.model, name: bid.name, items: bid.items, removed: [], quote: price(bid.items, bid, bid.calibration) };
    }
    if (!choice) throw new NotNow('There is no such deal to take.');
    this.#keepCap(quoteCost + choice.quote.limit, choice.quote.limit);
    const deal = makeDeal(choice, saved.bids, saved.task!);
    const { model, name, notIncluded } = deal;
    const { items, quote } = choice;
    const agreed: JobEvent = { type: 'deal', model, name, items, notIncluded, limit: quote.limit, quote };
    const change = { saved: { deal }, money: { spent: 0, reserved: 0, limit: quote.limit } };
    const command = saved.brief?.installCommand;
    if (command) this.#append(id, [agreed, { type: 'install', command, status: 'ask' }, { type: 'state', state: 'installing' }], change);
    else {
      this.#append(id, [agreed, { type: 'state', state: 'running' }], change);
      this.#start(id, (live) => this.#work(id, live));
    }
  }

  /** The user has seen the exact command, and says yes or no to it. */
  install(id: string, run: boolean): void {
    const { saved } = this.#need(id, 'installing');
    if (this.#live.has(id)) throw new NotNow('The install is already running.');
    const command = saved.brief!.installCommand!;
    if (!run) {
      this.#append(id, [{ type: 'install', command, status: 'skipped' }, { type: 'state', state: 'running' }]);
      this.#start(id, (live) => this.#work(id, live));
      return;
    }
    this.#append(id, [{ type: 'install', command, status: 'running' }]);
    this.#start(id, async (live) => {
      const failed = (output: string) => this.#append(id, [{ type: 'install', command, status: 'failed', output }]);
      const result = await reopenJob(id, this.#options.home)
        .then((prepared) => installPackages(prepared, command, live.now.signal))
        .catch((error: unknown) => failed(messageOf(error)));
      if (!result) return;
      if (result.exitCode !== 0) return failed(result.stopped === 'cancelled' ? 'You stopped it.' : tail(result.output));
      this.#append(id, [{ type: 'install', command, status: 'done' }, { type: 'state', state: 'running' }]);
      await this.#work(id, live);
    });
  }

  /** Before the deal, this ends the job. After it, the job is paused, and the user can choose. */
  async stop(id: string, now: boolean): Promise<void> {
    const { state } = this.#need(id, 'scouting', 'bidding', 'haggling', 'installing', 'running');
    const live = this.#live.get(id);
    if (state === 'running') {
      if (!live || live.now.signal.aborted || (live.pause.signal.aborted && !now)) return;
      this.#append(id, [{ type: 'stopping', now }]);
      live.pause.abort();
      if (now) live.now.abort();
      return;
    }
    if (state === 'installing' && live) return live.now.abort();
    await this.#once(id, () => this.#cancel(id, 'You cancelled this job. Your repo is as it was.'));
  }

  /** The answer to a pause. */
  async choose(id: string, choice: Choose): Promise<void> {
    const row = this.#need(id, 'paused');
    if (choice.do === 'undo') return this.#once(id, () => this.#cancel(id, 'You undid everything. Your repo is as it was.'));
    if (!row.saved.deal) {
      if (choice.do !== 'again') throw new NotNow('There is no work to keep yet. Try again, or undo everything.');
      this.#append(id, [{ type: 'state', state: row.saved.brief ? 'bidding' : 'scouting' }]);
      return this.#start(id, (live) => this.#quote(id, live));
    }
    const last = this.#options.store.events(id).findLast(({ event }) => event.type === 'paused')?.event;
    if (choice.do === 'again' && last?.type === 'paused' && last.reason === 'limit') throw new NotNow('Add money first. The next call could cross the limit.');
    if (choice.do === 'add') {
      const { limit, spent } = row.money!;
      this.#keepCap(row.quoteCost + limit + choice.amount, limit - spent + choice.amount);
    }
    if (choice.do === 'keep' && !row.progress) throw new NotNow('There is no work to keep yet. Carry on, or undo everything.');
    this.#append(id, [{ type: 'state', state: 'running' }]);
    this.#start(id, (live) => this.#work(id, live, choice.do === 'keep' ? { do: 'stop' } : choice));
  }

  /** The only place where the user's own files change, and only because they asked for it. */
  apply(id: string): Promise<void> {
    const { saved } = this.#need(id, 'review');
    return this.#once(id, async () => {
      const { ws } = await reopenJob(id, this.#options.home);
      await applyPatch(ws, saved.branch);
      await undoJob(id, this.#options.home);
      this.#append(id, [{ type: 'state', state: 'applied', why: `The changes are in your files${saved.branch ? ` on ${saved.branch}` : ''}. They are not committed yet, so you can still look at them.` }]);
    });
  }

  throwAway(id: string): Promise<void> {
    this.#need(id, 'review');
    return this.#once(id, () => this.#cancel(id, 'You threw the work away. Your repo is as it was.'));
  }

  // -------------------------------------------------------------- after a restart

  /** Jobs that were under way when the server stopped. None of them goes on by itself. */
  async restore(): Promise<void> {
    const open = this.#options.store.open();
    for (const { id, state } of open) {
      if (state === 'scouting' || state === 'bidding' || state === 'running') {
        this.#append(id, [{ type: 'paused', reason: 'restart' }, { type: 'state', state: 'paused' }]);
      } else if (state === 'installing') {
        const last = this.#options.store.events(id).findLast(({ event }) => event.type === 'install')?.event;
        if (last?.type === 'install' && last.status === 'running') this.#append(id, [{ ...last, status: 'ask' }]);
      } else if (state === 'draft') {
        await this.#cancel(id, 'Lowball was restarted before this job had begun.').catch(() => {});
      }
    }
    // Containers do not stop with the server. Without Docker there are none.
    const docker = open.length > 0 ? await connectDocker().catch(() => null) : null;
    if (docker) for (const { id } of open) await removeContainers(docker, id).catch(() => {});
  }

  /** Ends all calls and waits for them, so nothing is written after the database has closed. */
  async close(): Promise<void> {
    const all = [...this.#live.values()];
    for (const live of all) {
      live.pause.abort();
      live.now.abort();
    }
    await Promise.all(all.map((live) => live.done));
  }

  // -------------------------------------------------------------- the work itself

  async #quote(id: string, live: Live, fresh?: Prepared): Promise<void> {
    const { store, connection, home, retryDelayMs } = this.#options;
    const { job, saved, quoteCost } = store.job(id)!;
    const prepared = fresh ?? (await reopenJob(id, home));
    const { ws } = prepared;
    const signal = live.now.signal;
    const { lineup } = await this.#lineup(true);
    let spent = quoteCost;
    const quoteLimit = Math.min(QUOTE_LIMIT, this.#options.cap ?? QUOTE_LIMIT);
    let { brief, task, fileBytes = 0 } = saved;
    const onEvent = (event: LoopEvent) => this.#fromLoop(id, event);
    /** Saved around every call. Without it, a restart or a cancel would forget what was paid, and `again` would pay twice. */
    const spending = (before: Micros) => (more: Micros) => store.update(id, { quoteCost: before + more });
    const pauseWith = (why: string) => this.#append(id, [
      { type: 'quoted', spent }, { type: 'paused', reason: 'busy', why }, { type: 'state', state: 'paused' },
    ], { quoteCost: spent });

    if (!brief || !task) {
      const sandbox = await Sandbox.start(prepared.docker, prepared.image, ws);
      try {
        const found = await scout({
          job, ws, sandbox, worker: lineup.scout, connection, retryDelayMs, signal, onEvent,
          limit: quoteLimit - plannedBidCost(lineup.bidders) - spent, resume: this.#scouts.get(id), onSpend: spending(spent),
        });
        spent += found.spent;
        store.update(id, { quoteCost: spent });
        const { end } = found.result;
        if (signal.aborted) return;
        if (end.status === 'paused' && end.reason === 'busy') {
          this.#scouts.set(id, found.result);
          return pauseWith(end.why);
        }
        this.#scouts.delete(id);
        if (end.status !== 'finished') {
          throw new Error(`Scouting did not work. ${end.status === 'failed' ? end.error : end.status === 'paused' && end.reason === 'limit' ? `The ${showExact(quoteLimit)} for scouting and bids ran out.` : 'The scout did not send a brief that we can use.'}`);
        }
        brief = end.report satisfies Brief;
        ({ text: task, fileBytes } = await firstMessage(job, brief, { ws, sandbox, items: [], signal }));
      } finally {
        await sandbox.remove();
      }
      this.#append(id, [{ type: 'brief', brief }, { type: 'quoted', spent }, { type: 'state', state: 'bidding' }], { quoteCost: spent, saved: { brief, task, fileBytes } });
    }

    const result = await collectBids({
      job, brief, task, fileBytes, testCommand: brief.testCommand, bidders: lineup.bidders, connection, retryDelayMs, signal,
      // Read now, so a quote cannot move while the user haggles.
      calibrationFor: await loadCalibration(home), limit: quoteLimit - spent,
      onEvent: (_bidder, event) => { if (event.type === 'waiting') onEvent(event); },
      onSpend: spending(spent),
    });
    if (signal.aborted) return;
    spent += result.spent;
    const failed = result.failed.map(({ name, why }) => ({ type: 'no_bid', name, why }) as const);
    if (result.bids.length === 0) {
      this.#append(id, failed);
      return pauseWith('Nobody sent a bid.');
    }
    const bids = result.bids.map(({ model, name, voice, approach, risk, items, prices, startBytes, bytesPerToken = LIKELY_BYTES, fileBytes = 0, calibration }) => ({
      type: 'bid', model, name, voice, approach, risk, items, prices, startBytes, bytesPerToken, fileBytes, calibration,
      ...price(items, { prices, startBytes, bytesPerToken, fileBytes }, calibration),
    }) as const);
    this.#append(id, [...bids, ...failed, { type: 'quoted', spent }, { type: 'state', state: 'haggling' }], { quoteCost: spent, saved: { bids: result.bids } });
  }

  async #work(id: string, live: Live, choice?: PauseChoice): Promise<void> {
    const { store, connection, home, retryDelayMs } = this.#options;
    const { saved, progress, money, quoteCost } = store.job(id)!;
    const deal = saved.deal!;
    const testCommand = saved.brief!.testCommand;
    const prepared = await reopenJob(id, home);
    const result = await workOnDeal(prepared, deal, {
      testCommand,
      open: openModel({ model: deal.model, prices: deal.prices, free: saved.dev }, connection),
      home, retryDelayMs, signal: live.now.signal, pause: live.pause.signal, watchDiff: true,
      // The amounts are saved more often than the history, so they are newer.
      ...(progress && choice && { resume: { progress: { ...progress, meter: { ...progress.meter, ...money } }, choice } }),
      onProgress: (now) => store.update(id, { progress: now }),
      onEvent: (event) => {
        switch (event.type) {
          case 'baseline':
            return this.#append(id, [{ type: 'checked', before: reportOf(event.result) }]);
          case 'meter': {
            const { spent, reserved, limit } = event;
            return this.#append(id, [event], { money: { spent, reserved, limit } });
          }
          case 'diff':
            return this.#append(id, [shownDiff(event)]);
          case 'note':
            return this.#append(id, [event]);
          default:
            return this.#fromLoop(id, event);
        }
      },
      onPause: async ({ reason, why, short }) => {
        this.#append(id, [{ type: 'paused', reason, ...(why && { why }), ...(short && { short }) }, { type: 'state', state: 'paused' }]);
        return { do: 'leave' };
      },
    });
    if (result) await this.#review(id, deal, result, quoteCost, saved.dev);
  }

  async #review(id: string, deal: Deal, result: JobResult, quoteCost: Micros, dev: boolean): Promise<void> {
    await savePatch(result.ws);
    this.#append(id, [
      { type: 'checked', before: reportOf(result.before), after: reportOf(result.after) },
      shownDiff(result),
      { type: 'receipt', receipt: makeReceipt(deal, result, quoteCost, dev) },
      { type: 'state', state: 'review' },
    ]);
  }

  #fromLoop(id: string, event: LoopEvent): void {
    if (event.type === 'step' || event.type === 'tool_result' || event.type === 'waiting' || event.type === 'wrap_up') this.#append(id, [event]);
  }

  // -------------------------------------------------------------- helpers

  async #lineup(fresh = false): Promise<{ lineup: Lineup; notes: string[] }> {
    const { connection, dev, home, onlyModel } = this.#options;
    const book = await loadPrices({ fresh, home, ...(connection.fetch && { fetch: connection.fetch }) });
    const lineup = onlyModel ? lineUpOne(book, onlyModel) : lineUp(book, dev);
    const notes = lineup.missing.map((why) => `Not bidding: ${why}.`);
    if (book.old) notes.push(`The price list could not be loaded, so prices are from ${book.savedAt.toISOString().slice(0, 10)}.`);
    return { lineup, notes };
  }

  /** `total` is all that the job could cost, and `ahead` the part that is not spent yet. */
  #keepCap(total: Micros, ahead: Micros): void {
    const { cap, connection, dev } = this.#options;
    const broke = dev ? null : connection.wallet?.cannotPay(ahead);
    if (broke) throw new NotNow(broke);
    if (cap !== undefined && total > cap) throw new NotNow(`With this, the job could cost ${showExact(total)}, and your cap is ${showExact(cap)} for each job.`);
  }

  #need(id: string, ...states: JobState[]): JobRow {
    const row = this.#options.store.job(id);
    if (!row) throw new NotNow('There is no such job.');
    if (this.#busy.has(id) && states.length > 0) throw new NotNow('Lowball is still working on your last click.');
    if (states.length > 0 && !states.includes(row.state)) throw new NotNow(`This job is ${row.state} now, so that is not possible any more.`);
    return row;
  }

  /** So a double click does not do a thing twice. */
  async #once(id: string, work: () => Promise<void>): Promise<void> {
    this.#busy.add(id);
    try {
      await work();
    } finally {
      this.#busy.delete(id);
    }
  }

  /** Runs on its own. The next piece of work on a job waits until the last one has cleaned up. */
  #start(id: string, work: (live: Live) => Promise<void>): void {
    const before = this.#live.get(id)?.done;
    const live: Live = { pause: new AbortController(), now: new AbortController(), done: Promise.resolve() };
    live.done = (async () => {
      await before;
      await work(live);
    })()
      .catch((error: unknown) => this.#broke(id, error))
      .finally(() => { if (this.#live.get(id) === live) this.#live.delete(id); });
    this.#live.set(id, live);
  }

  /** Something outside the job went wrong, such as Docker. Work that was paid for is never thrown away. */
  async #broke(id: string, error: unknown): Promise<void> {
    const why = messageOf(error);
    const row = this.#options.store.job(id)!;
    if (row.progress) return this.#append(id, [{ type: 'paused', reason: 'busy', why }, { type: 'state', state: 'paused' }]);
    await undoJob(id, this.#options.home).catch(() => {});
    this.#append(id, [{ type: 'state', state: 'failed', why }]);
  }

  async #cancel(id: string, why: string): Promise<void> {
    const live = this.#live.get(id);
    live?.now.abort();
    await live?.done;
    await undoJob(id, this.#options.home);
    this.#scouts.delete(id);
    // Bids that nobody waited for cost money too, so the last screen shows it.
    const { quoteCost } = this.#options.store.job(id)!;
    this.#append(id, [...(quoteCost > 0 ? [{ type: 'quoted', spent: quoteCost } as const] : []), { type: 'state', state: 'cancelled', why }]);
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const tail = (text: string) => printable(text).slice(-SHOWN_OUTPUT);
const reportOf = (run: TestRun): TestReport => run && { passed: run.passed, output: tail(run.result.output) };

function shownDiff({ patch, files }: { patch: string; files: Change[] }): Extract<JobEvent, { type: 'diff' }> {
  const cut = patch.length > SHOWN_PATCH ? patch.lastIndexOf('\n', SHOWN_PATCH) + 1 : patch.length;
  return { type: 'diff', files, patch: patch.slice(0, cut) + (cut < patch.length ? '[The rest is too long to show here.]\n' : '') };
}
