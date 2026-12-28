/**
 * Does the jobs of the public demo for real, and saves their events in packages/web/demo/jobs.
 * It clicks what a user would click, and nobody touches the events afterwards.
 *
 *   node --env-file=.env packages/web/demo/record.ts <id> [...]   paid models, a few cents for each job
 *
 * These jobs count for the limits of 24 hours, like any other paid job.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { loadTasks, makeTaskRepo } from '../../../evals/tasks.ts';
import type { NumberedEvent } from '../../core/events.ts';
import { showExact } from '../../core/money.ts';
import { addEvents, EMPTY_VIEW, type JobView } from '../../core/view.ts';
import { Store } from '../../server/db.ts';
import type { Connection } from '../../server/models.ts';
import { Runner } from '../../server/runner.ts';
import { limitsFrom, Wallet } from '../../server/wallet.ts';
import { defaultHome } from '../../server/workspace.ts';
import { privateThings } from './check.ts';
import { JOBS, type DemoJob } from './jobs.ts';
import type { Recording } from './player.ts';

export const JOBS_DIR = path.join(import.meta.dirname, 'jobs');
const SLOWEST_JOB_MS = 15 * 60_000;

export async function record(demo: DemoJob, connection: Connection, options: { say?: (line: string) => void; retryDelayMs?: number; dev?: boolean } = {}): Promise<Recording> {
  const say = options.say ?? (() => {});
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lowball-demo-'));
  const repo = path.join(folder, demo.repo);
  const [task] = await loadTasks([demo.task]);
  await makeTaskRepo(task!, repo);
  const store = new Store(path.join(folder, 'home'));
  const runner = new Runner({ store, connection, dev: options.dev ?? false, home: path.join(folder, 'home'), retryDelayMs: options.retryDelayMs });
  try {
    const id = await runner.create({ repo, job: demo.job ?? task!.job });
    let view: JobView = EMPTY_VIEW;
    const events: NumberedEvent[] = [];
    let wake = () => {};
    runner.listen(id, 0, (event) => { events.push(event); view = addEvents(view, [event]); wake(); });
    const until = async (...states: JobView['state'][]) => {
      const late = setTimeout(() => { void runner.stop(id, true); }, SLOWEST_JOB_MS);
      while (!states.includes(view.state)) {
        if (view.state === 'failed' || (view.state === 'paused' && !states.includes('paused'))) throw new Error(`${demo.id} stopped: ${view.why ?? view.paused?.why ?? view.paused?.reason}`);
        await new Promise<void>((resolve) => { wake = resolve; });
      }
      clearTimeout(late);
      return view;
    };

    const { bids, quoteCost } = await until('haggling');
    say(`${demo.id}: ${bids.map(({ name, limit }) => `${name} ${showExact(limit)}`).join(', ')}. Scouting and bids: ${showExact(quoteCost)}`);
    const bid = bids.find(({ name }) => name === demo.model);
    if (!bid) throw new Error(`${demo.model} sent no bid.`);
    const { parts = [], lock = [] } = demo.offers ?? {};
    let agreed: number | null = null;
    for (const part of parts) {
      runner.offer(id, { model: bid.model, amount: Math.floor(bid.limit * part), locked: lock });
      const counter = view.offers.at(-1)!.counter!;
      say(`${demo.id}: ${counter.line}`);
      // Like a user who wants this model: offer more until it says yes.
      if (counter.choice?.model === bid.model) { agreed = view.offers.length; break; }
    }
    if (parts.length > 0 && !agreed) throw new Error('No offer got a smaller deal from this model.');
    runner.take(id, agreed ? { counter: agreed } : { model: bid.model });

    while ((await until('review', 'paused')).state === 'paused') {
      if (view.paused?.reason !== 'limit') throw new Error(`${demo.id} paused: ${view.paused?.why ?? view.paused?.reason}`);
      // Half of the first limit again, which is what the screen suggests too.
      const amount = Math.ceil(Math.max(view.deal!.limit / 2, (view.paused.short ?? 0) * 3));
      say(`${demo.id}: paused at ${showExact(view.meter!.spent)} of ${showExact(view.meter!.limit)}. Adding ${showExact(amount)}`);
      await runner.choose(id, { do: 'add', amount });
      await until('running', 'review');
    }
    const receipt = view.receipt!;
    say(`${demo.id}: ${receipt.tests.verdict} Work ${showExact(receipt.workCost)} of ${showExact(receipt.limit)}, in all ${showExact(receipt.total)}. ${receipt.endedEarly ?? ''}`);
    const upToReview = events.slice(0, events.findIndex(({ event }) => event.type === 'state' && event.state === 'review') + 1);
    await runner.throwAway(id);
    const day = new Date(events[0]!.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { id: demo.id, recordedOn: day, events: upToReview };
  } finally {
    await runner.close();
    store.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Saves nothing when there is something private in it. */
export function save(recording: Recording, to = JOBS_DIR): string {
  const text = `${JSON.stringify(recording, null, 1)}\n`;
  const found = privateThings(text);
  if (found.length > 0) throw new Error(`${recording.id} is not saved, because it has ${found.join(' and ')} in it.`);
  const file = path.join(to, `${recording.id}.json`);
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const chosen = JOBS.filter(({ id }) => positionals.includes(id));
  const apiKey = process.env['OPENROUTER_API_KEY'];
  if (!apiKey || chosen.length === 0) {
    console.error(apiKey ? `Say which jobs: ${JOBS.map(({ id }) => id).join(', ')}` : 'OPENROUTER_API_KEY is not set.');
    process.exit(1);
  }
  const wallet = new Wallet(defaultHome(), limitsFrom(process.env));
  for (const demo of chosen) {
    try {
      const recording = await record(demo, { apiKey, wallet }, { say: console.log });
      console.log(`Saved ${path.relative(process.cwd(), save(recording))}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
