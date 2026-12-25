/**
 * npm run evals
 * Three modes on every task, with the same bids. With --measure: one deal of each model on half of the tasks, to fit the price formula. It starts with three tasks, works out from them
 * what the rest will cost, and goes on only if the total stays under EVAL_LIMIT_USD. Everything is
 * saved as it finishes, so the same command carries on after a crash or when the credit ran out.
 */
import { renameSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { answer, choicesFor, type Choice, type PricedBid } from '../packages/core/haggle.ts';
import { parseAmount, showExact, type Micros } from '../packages/core/money.ts';
import models from '../models.json' with { type: 'json' };
import { startCalibration } from '../packages/server/calibration.ts';
import { collectBids, plannedBidCost, QUOTE_LIMIT } from '../packages/server/bids.ts';
import type { LoopEvent } from '../packages/server/agent/loop.ts';
import { firstMessage, makeDeal, prepareJob, reopenJob, undoJob, workOnDeal, type Deal, type JobResult, type Pause, type Prepared, type Progress } from '../packages/server/jobs.ts';
import { lineUp, openModel, type Bidder, type Connection, type Lineup } from '../packages/server/models.ts';
import { freeRequests, keyUsage } from '../packages/server/openrouter.ts';
import { loadPrices } from '../packages/server/prices.ts';
import { makeReceipt } from '../packages/server/receipt.ts';
import { Sandbox, SandboxError } from '../packages/server/sandbox.ts';
import { recordOf } from '../packages/server/meter.ts';
import { scout, type ScoutResult } from '../packages/server/scout.ts';
import { defaultHome } from '../packages/server/workspace.ts';
import { README, writeReadme } from './report.ts';
import {
  Budget, codeNow, isComplete, isDeal, loadResults, MODES, modesOf, nextFile, paidBefore, paidFor, RESULTS_DIR, ResultsFile, runKey,
  type EvalRun, type Mode, type NoDeal, type OpenRun, type Results, type Sort, type TaskQuote,
} from './results.ts';
import { splitTasks } from './split.ts';
import { loadTasks, makeTaskRepo, runHidden, type Task } from './tasks.ts';

/** One easy task and two hard ones, in both languages. All three are in the half for fitting, so a measuring run can use them too. */
export const PILOT = ['ts-stuck-error', 'ts-refund-too-much', 'py-null-comparisons'];
/** A measuring run only needs one deal of each model. */
const MEASURED: Mode[] = ['full', 'cheapest'];
const DEFAULT_LIMIT = '5';
const AT_ONCE = 4;
/** After the retries of the call itself, a busy provider gets this many more chances. */
const PATIENCE = 2;

export type EvalOptions = {
  sort: Sort;
  /** null: all of them, or for a measuring run, the half for fitting. */
  only: string[] | null;
  pilotOnly: boolean;
  /** Why the results so far do not count, to start all over. */
  again: string | null;
  limit: Micros;
  connection: Connection;
  /** Jobs, repos and unfinished work. Not in the repo. */
  home: string;
  resultsDir: string;
  readme: string;
  signal: AbortSignal;
  say: (text: string) => void;
  code?: { code: string; commit: string; clean: boolean };
  waitMs?: number;
  retryDelayMs?: number;
};

/** Nothing can go on until somebody does something. What is done is saved. */
class Stop extends Error {}

export async function runEvals(options: EvalOptions): Promise<boolean> {
  const { sort, only, connection, home, resultsDir, say, signal } = options;
  const dev = sort === 'dev';
  const everything = await loadTasks(only ?? []);
  const halves = splitTasks(everything);
  const tasks = sort === 'measure' && !only ? everything.filter(({ id }) => halves[id] === 'fit') : everything;
  const saved = loadResults(resultsDir, sort);
  const { data: results, save } = await openResults(options, saved, tasks);
  // The limit is for everything together, so older results count too.
  const others = (dev ? saved.reduce((sum, { data }) => sum + paidFor(data), 0) : paidBefore(resultsDir)) - paidFor(results);
  const budget = new Budget(options.limit, others + paidFor(results));
  const book = await loadPrices({ fresh: true, home, ...(connection.fetch && { fetch: connection.fetch }) });
  const lineup = lineUp(book, dev);
  if (book.old) throw new Error('The price list could not be loaded, so nothing was started.');
  if (lineup.missing.length > 0) throw new Error(`Not everybody can bid: ${lineup.missing.join('; ')}.`);
  const context: Context = { ...options, results, save, budget, lineup, middle: bidderFor(lineup, 1), cheap: bidderFor(lineup, 0) };

  const pilot = only ? [] : tasks.filter((task) => PILOT.includes(task.id));
  const rest = tasks.filter((task) => !pilot.includes(task));
  let stopped = pilot.length > 0 ? await workThrough(context, pilot) : null;
  if (!stopped && pilot.length > 0) {
    const estimate = estimateAll(context, pilot, tasks);
    const total = others + results.lost + estimate;
    const enough = total < options.limit;
    say(`\nThe ${pilot.length} pilot tasks cost ${showExact(paidOn(context, pilot))}. All ${tasks.length} would cost about ${showExact(estimate)}. With everything paid before, that is ${showExact(total)} of ${showExact(options.limit)}.`);
    if (options.pilotOnly) return true;
    if (!enough) stopped = 'That is over the limit, so the other tasks were not started.';
  }
  stopped ??= await workThrough(context, rest);

  if (!isComplete(results)) {
    const done = Object.keys(results.runs).length;
    say(`\nNot complete: ${done} of ${tasks.length * modesOf(results).length} runs are done. ${stopped ?? 'Some are still open.'}\nPaid so far: ${showExact(budget.spent)}. Run the same command again to carry on.`);
    return false;
  }
  if (!results.finishedAt) {
    results.usage.after = dev ? null : await settledUsage(connection, options.waitMs ?? 20_000);
    results.finishedAt = new Date().toISOString();
    save();
  }
  say(`\nAll ${tasks.length} tasks are done in the modes ${modesOf(results).join(', ')}. Paid in total: ${showExact(budget.spent)}.`);
  if (sort === 'run' && !only) say(writeReadme(resultsDir, options.readme) ? 'The table in the README is new.' : 'The table in the README was already right.');
  return true;
}

/** OpenRouter adds up its costs up to 20 seconds after it answers. So ask until the number stays the same. */
async function settledUsage(connection: Connection, waitMs: number): Promise<number | null> {
  let last = await keyUsage(connection);
  for (let tries = 0; tries < 6; tries++) {
    await sleep(waitMs);
    const now = await keyUsage(connection);
    if (now !== null && now === last) break;
    last = now ?? last;
  }
  return last;
}

type Context = EvalOptions & {
  results: ResultsFile['data'];
  save: () => void;
  budget: Budget;
  lineup: Lineup;
  middle: Bidder;
  cheap: Bidder;
};

const bidderFor = (lineup: Lineup, place: number): Bidder => {
  const id = models.bidders[place]!.model;
  const bidder = lineup.bidders.find((entry) => entry.standsFor === id);
  if (!bidder) throw new Error(`${id} cannot bid.`);
  return bidder;
};

const isUnused = (data: Results) => paidFor(data) === 0 && Object.keys(data.runs).length === 0;

/** Carries on with the newest results, if they belong to the same code and tasks. */
async function openResults({ sort, only, again, home, resultsDir, connection, say, code = codeNow() }: EvalOptions, saved: ResultsFile[], tasks: Task[]) {
  const dev = sort === 'dev';
  const modes = sort === 'measure' ? MEASURED : [...MODES];
  if (!dev && !code.clean) throw new Error('Commit the code and the tasks first. Otherwise nobody can tell what the results belong to.');
  const last = saved.at(-1);
  const ids = tasks.map((task) => task.id);
  const halves = splitTasks(await loadTasks());
  const same = last && last.data.code === code.code && last.data.tasks.join() === ids.join();
  if (last && same && !again) {
    say(`Carrying on with ${path.basename(last.file)}: ${Object.keys(last.data.runs).length} of ${ids.length * modes.length} runs are done.`);
    return { data: last.data, save: () => last.save() };
  }
  if (last && !dev && !again && !isUnused(last.data)) {
    throw new Error(`The code or the tasks have changed since ${path.basename(last.file)}. Results of two versions cannot be mixed. To run everything again, say why: npm run evals -- --again "<reason>"`);
  }
  // A start that was refused before anything was paid leaves nothing to keep.
  const fresh = new ResultsFile(last && isUnused(last.data) ? last.file : nextFile(resultsDir, sort), {
    dev, modes, startedAt: new Date().toISOString(), finishedAt: null, code: code.code, commit: code.commit, tasks: ids,
    about: Object.fromEntries(tasks.map(({ id, level }) => [id, { level, half: halves[id]! }])),
    replaces: last && again && !isUnused(last.data) ? { file: path.basename(last.file), done: Object.keys(last.data.runs).length, why: again } : null,
    quotes: {}, runs: {}, open: {}, lost: 0, usage: { before: await keyUsage(connection), after: null },
  });
  fresh.save();
  // Unfinished jobs of the older results never go on. What they cost still counts.
  if (fresh.data.replaces) for (const { job } of Object.values(last!.data.open)) await undoJob(job, home).catch(() => {});
  say(`New results in ${path.basename(fresh.file)}${only ? `, for ${ids.join(', ')}` : ''}.`);
  return { data: fresh.data, save: () => fresh.save() };
}

const paidOn = ({ results }: Context, tasks: Task[]): Micros => tasks.reduce((sum, { id }) => {
  const runs = modesOf(results).map((mode) => results.runs[runKey(id, mode)]);
  return sum + (results.quotes[id]?.spent ?? 0) + runs.reduce((total, run) => total + (isDeal(run) && !run.sameAsFull ? run.spent : 0), 0);
}, 0);

/** A hard task costs several times more than an easy one, so each level counts for itself. */
function estimateAll(context: Context, pilot: Task[], tasks: Task[]): Micros {
  const at = (list: Task[], level: Task['level']) => list.filter((task) => task.level === level);
  return Math.round((['easy', 'hard'] as const).reduce((sum, level) => {
    const known = at(pilot, level).length > 0 ? at(pilot, level) : pilot;
    return sum + (paidOn(context, known) / known.length) * at(tasks, level).length;
  }, 0));
}

/** A few tasks at once. Returns why it stopped, or null when it went through all of them. */
async function workThrough(context: Context, tasks: Task[]): Promise<string | null> {
  const halt = new AbortController();
  const signal = AbortSignal.any([context.signal, halt.signal]);
  const queue = tasks.filter(({ id }) => modesOf(context.results).some((mode) => !context.results.runs[runKey(id, mode)]));
  let why: string | null = null;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
    for (let task = queue.shift(); task && !signal.aborted; task = queue.shift()) {
      try {
        await workOnTask({ ...context, signal }, task);
      } catch (error) {
        why ??= error instanceof Error ? error.message : String(error);
        if (!(error instanceof Stop)) context.say(`${task.id}: ${error instanceof Error ? error.stack : error}`);
        halt.abort(); // The others finish the call they are in, and keep their place.
      }
    }
  }));
  return why ?? (context.signal.aborted ? 'You stopped it.' : null);
}

async function workOnTask(context: Context, task: Task): Promise<void> {
  const { results, save, middle, cheap, say, signal } = context;
  const quote = await quoteTask(context, task);
  const record = (mode: Mode, run: EvalRun | NoDeal) => {
    results.runs[runKey(task.id, mode)] = run;
    delete results.open[runKey(task.id, mode)];
    save();
    say(describe(task, mode, run));
  };
  for (const mode of modesOf(results)) {
    if (results.runs[runKey(task.id, mode)]) continue;
    if (signal.aborted) throw new Stop('Stopped.');
    const bidder = mode === 'cheapest' ? cheap : middle;
    const choice = chooseDeal(mode, quote.bids.find((bid) => bid.model === bidder.model));
    if (!choice) {
      const why = quote.noBid.find(({ model }) => model === bidder.model)?.why ?? 'The scout sent no brief that we can use.';
      record(mode, { noDeal: why, passed: false });
      continue;
    }
    const full = results.runs[runKey(task.id, 'full')];
    if (mode === 'haggled' && choice.removed.length === 0 && isDeal(full)) {
      record(mode, { ...full, sameAsFull: true });
      continue;
    }
    await doDeal(context, task, mode, choice, makeDeal(choice, quote.bids, quote.message!), bidder, (run) => record(mode, run));
  }
}

/** What each mode agrees to. Haggled offers the middle bidder its own lowest price, so the job stays with it. */
export function chooseDeal(mode: Mode, bid: PricedBid | undefined): Choice | null {
  if (!bid) return null;
  const choices = choicesFor(bid, []);
  if (mode !== 'haggled') return choices[0]!; // Nothing removed.
  const lowest = Math.min(...choices.map((choice) => choice.quote.limit));
  return answer(lowest, [bid], [], bid.model).choice;
}

const isBusy = (end: { status: string; reason?: string }): end is { status: 'paused'; reason: 'busy'; why: string; stuck?: true } =>
  end.status === 'paused' && end.reason === 'busy';

/**
 * Scouting and three bids, paid for once. Each part is saved when it is there, so only what is
 * missing is asked for again. A stop waits for these calls, because one that is cut off costs money too.
 */
async function quoteTask(context: Context, task: Task): Promise<TaskQuote> {
  const { results, save, budget, lineup, connection, home, retryDelayMs, signal, say } = context;
  const quote = results.quotes[task.id] ??= { scout: null, brief: null, message: null, scouted: false, bids: [], noBid: [], calls: {}, spent: 0 };
  const keep = (model: string, event: LoopEvent) => {
    if (event.type === 'usage') ((quote.calls ??= {})[model] ??= []).push(recordOf(event.usage, event.bytes));
  };
  const missing = () => lineup.bidders.filter(({ model }) => ![...quote.bids, ...quote.noBid].some((entry) => entry.model === model));
  if (quote.scouted && (!quote.message || missing().length === 0)) return quote;

  const before = quote.spent + results.lost;
  const allowed = QUOTE_LIMIT - quote.spent;
  if (!(await budget.hold(allowed, signal))) throw new Stop(`There is not enough left for the bids on ${task.id}.`);
  const wait = (tries: number) => sleep((context.waitMs ?? 30_000) * 2 ** tries, undefined, { signal }).catch(() => {});
  try {
    if (!quote.scouted) await scoutTask();
    if (signal.aborted) throw new Stop('Stopped.');
    for (let tries = 0; quote.message && missing().length > 0; tries++) {
      const { bids, failed, spent } = await collectBids({
        job: task.job, brief: quote.brief!, task: quote.message, fileBytes: quote.files!.reduce((sum, { bytes }) => sum + bytes, 0), testCommand: task.test, bidders: missing(), connection, retryDelayMs,
        // The same rules for every quote, so the order of the tasks does not matter.
        calibrationFor: startCalibration, limit: QUOTE_LIMIT - quote.spent, onEvent: ({ model }, event) => keep(model, event),
      });
      quote.spent += spent;
      quote.bids.push(...bids);
      const patient = tries < PATIENCE && !signal.aborted;
      const needed = [context.middle.model, context.cheap.model];
      const stuck = failed.find((entry) => entry.busy && needed.includes(entry.model) && (entry.stuck || !patient));
      // No mode needs the strong bidder, so the job does not wait for it for ever. But if the whole
      // run stops here, it is asked again next time like the others.
      const later = failed.filter((entry) => entry.busy && (stuck || needed.includes(entry.model) || (patient && !entry.stuck)));
      quote.noBid.push(...failed.filter((entry) => !later.includes(entry)).map(({ model, name, why }) => ({ model, name, why })));
      save();
      if (stuck) throw new Stop(`${stuck.name}: ${stuck.why}`);
      if (later.length > 0) await wait(tries);
    }
    say(`${task.id}: ${quote.bids.map((bid) => `${bid.name} ${showExact(choicesFor(bid, [])[0]!.quote.limit)}`).join(', ') || 'no bids'}`);
    return quote;
  } finally {
    save();
    budget.settle(allowed, quote.spent + results.lost - before);
  }

  async function scoutTask(): Promise<void> {
    const repo = path.join(home, 'repos', `${task.id}-quote`);
    const { docker, image, ws } = await freshJob(task, repo, home);
    try {
      const sandbox = await Sandbox.start(docker, image, ws);
      try {
        quote.scout = { model: lineup.scout.model, prices: lineup.scout.prices };
        let resume: ScoutResult['result'] | undefined;
        for (let tries = 0; ; tries++) {
          const { result, spent } = await scout({
            job: task.job, ws, sandbox, worker: lineup.scout, connection, limit: QUOTE_LIMIT - plannedBidCost(lineup.bidders) - quote.spent, retryDelayMs, resume,
            onEvent: (event) => keep(lineup.scout.model, event),
          });
          quote.spent += spent;
          const { end } = result;
          if (isBusy(end)) {
            if (!end.stuck && tries < PATIENCE && !signal.aborted) {
              resume = result;
              await wait(tries);
              continue;
            }
            results.lost += quote.spent;
            quote.spent = 0;
            throw new Stop(`${lineup.scout.name}: ${end.why}`);
          }
          if (end.status === 'finished') {
            // The user of this repo knows its test command, so the scout's guess does not matter.
            quote.brief = { ...end.report, testCommand: task.test, installCommand: null };
            const first = await firstMessage(task.job, quote.brief, { ws, sandbox, items: [] });
            quote.message = first.text;
            quote.files = first.files;
          }
          quote.scouted = true;
          save();
          return;
        }
      } finally {
        await sandbox.remove();
      }
    } finally {
      await undoJob(ws.id, home);
      await fs.rm(repo, { recursive: true, force: true });
    }
  }
}

async function freshJob(task: Task, repo: string, home: string): Promise<Prepared> {
  await fs.rm(repo, { recursive: true, force: true });
  await fs.mkdir(path.dirname(repo), { recursive: true });
  await makeTaskRepo(task, repo);
  return prepareJob(repo, { home });
}

/** Does the work of one deal, or carries on with it, and then runs the hidden tests. */
async function doDeal(context: Context, task: Task, mode: Mode, choice: Choice, deal: Deal, bidder: Bidder, record: (run: EvalRun) => void): Promise<void> {
  const { results, save, budget, connection, home, retryDelayMs, signal } = context;
  const key = runKey(task.id, mode);
  const repo = path.join(home, 'repos', `${task.id}-${mode}`);
  const progressFile = path.join(home, 'open', `${task.id}-${mode}.json`);
  const started = Date.now();

  let open = results.open[key];
  let progress: SavedProgress | null = open ? await readJson(progressFile) : null;
  if (open && !progress) {
    // It was cut off before its first step was saved. What that call cost still counts.
    results.lost += open.spent + open.reserved;
    await undoJob(open.job, home).catch(() => {});
    open = undefined;
  }
  const already = open ? open.spent + open.reserved : 0;
  budget.spent -= already;
  if (!(await budget.hold(deal.limit, signal))) {
    budget.spent += already;
    throw new Stop(`There is not enough left for ${task.id}, ${mode}. Its limit is ${showExact(deal.limit)}.`);
  }

  const prepared = open ? await reopenJob(open.job, home) : await freshJob(task, repo, home);
  const now: OpenRun = results.open[key] = open ?? { job: prepared.ws.id, spent: 0, reserved: 0 };
  save();
  let wrapUp = progress?.wrapUp ?? false;
  let tries = 0;
  let why = 'Stopped.';
  try {
    await fs.mkdir(path.dirname(progressFile), { recursive: true });
    const result = await workOnDeal(prepared, deal, {
      testCommand: task.test, open: openModel(bidder, connection), home, retryDelayMs, pause: signal,
      ...(progress && { resume: { progress: { ...progress.progress, meter: { ...progress.progress.meter, spent: now.spent, reserved: now.reserved } }, choice: { do: 'again' } as const } }),
      onProgress: (latest) => {
        progress = { progress: latest, wrapUp };
        // First to another file, so a crash cannot leave half of it.
        writeFileSync(`${progressFile}.tmp`, JSON.stringify(progress));
        renameSync(`${progressFile}.tmp`, progressFile);
      },
      onEvent: (event) => {
        if (event.type === 'wrap_up') wrapUp = true;
        if (event.type === 'waiting') context.say(`${task.id}, ${mode}: waiting ${event.seconds} seconds. ${event.why}`);
        if (event.type !== 'meter') return;
        now.spent = event.spent;
        now.reserved = event.reserved;
        save();
      },
      onPause: async (pause: Pause) => {
        // Nobody is here to add money, so the work so far is the result.
        if (pause.reason === 'limit' || pause.reason === 'repeat') return { do: 'stop' };
        if (pause.why) why = `${bidder.name}: ${pause.why}`;
        if (pause.reason !== 'busy' || pause.stuck || tries >= PATIENCE) return { do: 'leave' };
        await sleep((context.waitMs ?? 30_000) * 2 ** tries++, undefined, { signal }).catch(() => {});
        return signal.aborted ? { do: 'leave' } : { do: 'again' };
      },
    });
    if (!result) throw new Stop(why);
    const run = await judge(task, prepared, choice, deal, result, wrapUp);
    // Saved before anything is deleted, so a crash here cannot lose it.
    record({ ...run, seconds: Math.round((Date.now() - started) / 1000) });
    await undoJob(prepared.ws.id, home);
    await fs.rm(repo, { recursive: true, force: true });
    await fs.rm(progressFile, { force: true });
  } finally {
    budget.settle(deal.limit, now.spent + now.reserved);
  }
}

type SavedProgress = { progress: Progress; wrapUp: boolean };

async function readJson(file: string): Promise<SavedProgress | null> {
  return fs.readFile(file, 'utf8').then((text) => JSON.parse(text) as SavedProgress, () => null);
}

/** The agent has stopped, so now the hidden tests may go in. */
async function judge(task: Task, { docker, image, ws }: Prepared, choice: Choice, deal: Deal, result: JobResult, wrapUp: boolean): Promise<EvalRun> {
  const receipt = makeReceipt(deal, result, 0, false);
  const box = await Sandbox.start(docker, image, ws);
  let hidden: EvalRun['hidden'];
  try {
    const tests = [...(await runHidden(task, ws.work, box))];
    const failed = tests.filter(([, passed]) => !passed).map(([name]) => name);
    hidden = { passed: tests.length - failed.length, total: tests.length, failed };
  } catch (error) {
    if (error instanceof SandboxError) throw error;
    // Work that makes the tests hang or crash is wrong work.
    hidden = { passed: 0, total: 0, failed: [], error: error instanceof Error ? error.message.slice(0, 500) : String(error) };
  } finally {
    await box.remove();
  }
  return {
    model: choice.model, name: choice.name,
    items: choice.items.map(({ title, kind }, index) => ({ title, kind, status: receipt.items[index]!.status })),
    dropped: choice.removed.map(({ title, kind }) => ({ title, kind })),
    quote: choice.quote, prices: deal.prices, spent: result.spent, steps: result.steps, endedEarly: receipt.endedEarly, ...(result.end.status === 'paused' && { paused: result.end.reason }), wrapUp, misses: result.misses.length,
    own: { before: result.before?.passed ?? null, after: result.after?.passed ?? null },
    hidden, passed: hidden.total > 0 && hidden.failed.length === 0,
    tools: result.tools, calls: result.calls, seconds: 0, patch: result.patch,
  };
}

function describe(task: Task, mode: Mode, run: EvalRun | NoDeal): string {
  const name = `${task.id}, ${mode}`;
  if ('noDeal' in run) return `${name}: NO DEAL. ${run.noDeal}`;
  const cost = `${showExact(run.spent)} of ${showExact(run.quote.limit)}, estimate ${showExact(run.quote.mid)}`;
  const hidden = run.hidden.error ? 'the hidden tests did not run' : `hidden tests ${run.hidden.passed} of ${run.hidden.total}`;
  return `${name}: ${run.passed ? 'passed' : 'FAILED'}, ${hidden}. ${run.name}, ${cost}${run.sameAsFull ? '. Nothing to drop, so this is the full deal' : ''}${run.endedEarly ? `. ${run.endedEarly}` : ''}`;
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { dev: { type: 'boolean' }, measure: { type: 'boolean' }, pilot: { type: 'boolean' }, tasks: { type: 'string' }, again: { type: 'string' } } });
  const { OPENROUTER_API_KEY: apiKey, EVAL_LIMIT_USD = DEFAULT_LIMIT } = process.env;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set. Put it in .env.');
  const limit = parseAmount(EVAL_LIMIT_USD);
  if (!limit) throw new Error(`EVAL_LIMIT_USD is "${EVAL_LIMIT_USD}". That is not an amount.`);
  const dev = values.dev ?? false;
  if (values.tasks && !dev) throw new Error('Some tasks only is for --dev. The results in the README need all of them.');
  if (values.measure && dev) throw new Error('Choose --measure or --dev. Free models say nothing about real costs.');
  const connection: Connection = { apiKey };
  if (dev) {
    const free = await freeRequests(connection);
    console.log(`Free models at test prices. These results never go into the README. Free requests left today: ${free?.remaining ?? 'unknown'}.`);
  }
  const stop = new AbortController();
  process.once('SIGINT', () => {
    console.log('\nStopping. Calls that are under way finish first, and everything is saved.');
    stop.abort();
  });
  const done = await runEvals({
    sort: dev ? 'dev' : values.measure ? 'measure' : 'run', only: values.tasks?.split(',') ?? null, pilotOnly: values.pilot ?? false, again: values.again ?? null, limit, connection,
    home: path.join(defaultHome(), 'evals'), resultsDir: RESULTS_DIR, readme: README, signal: stop.signal, say: (text) => console.log(text),
  });
  return done ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main().catch((error: Error) => {
    console.error(error.message);
    return 1;
  });
}
