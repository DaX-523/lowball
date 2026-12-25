/**
 * npm run evals:readme
 * Writes the results into the README, between two markers. No number there is typed by hand.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { showExact, type Micros } from '../packages/core/money.ts';
import type { Kind } from '../packages/core/pricing.ts';
import { isComplete, isDeal, loadResults, MODES, paidFor, RESULTS_DIR, runKey, type EvalRun, type Mode, type Results } from './results.ts';

export const README = path.resolve(import.meta.dirname, '../README.md');
const START = '<!-- Made by npm run evals:readme. Do not edit by hand. -->';
const END = '<!-- End of the results -->';

export type ModeReport = {
  mode: Mode;
  /** Everybody who did the work in this mode. That is one model, unless nobody made a deal. */
  names: string[];
  tasks: number;
  passed: number;
  /** Scouting, bids and work. */
  total: Micros;
  crossed: number;
  misses: number;
  atLimit: number;
  /** The middle one of (real - estimate) / estimate. */
  gap: number | null;
  withMessage: Skips;
  withoutMessage: Skips;
};
/** `jobs` had at least one item skipped, `items` counts them. */
export type Skips = { jobs: number; items: number; ofJobs: number; ofItems: number };

/** Not done, or nobody said so. A job that ended without `finish` skipped everything. */
const skippedIn = (run: EvalRun) => run.items.filter((item) => item.status !== 'done').length;

function skips(runs: EvalRun[]): Skips {
  return {
    jobs: runs.filter((run) => skippedIn(run) > 0).length, ofJobs: runs.length,
    items: runs.reduce((sum, run) => sum + skippedIn(run), 0), ofItems: runs.reduce((sum, run) => sum + run.items.length, 0),
  };
}

export function middle(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}
const gapOf = (run: EvalRun) => (run.spent - run.quote.mid) / run.quote.mid;

export function reportMode(results: Results, mode: Mode): ModeReport {
  const all = results.tasks.map((task) => results.runs[runKey(task, mode)]!);
  const deals = all.filter(isDeal);
  const quotes = results.tasks.reduce((sum, task) => sum + (results.quotes[task]?.spent ?? 0), 0);
  return {
    mode, names: [...new Set(deals.map((run) => run.name))], tasks: all.length,
    passed: all.filter((run) => run.passed).length,
    total: quotes + deals.reduce((sum, run) => sum + run.spent, 0),
    crossed: deals.filter((run) => run.spent > run.quote.limit).length,
    misses: deals.reduce((sum, run) => sum + run.misses, 0),
    atLimit: deals.filter((run) => run.endedEarly === 'The next call could cross the limit.').length,
    gap: middle(deals.map(gapOf)),
    withMessage: skips(deals.filter((run) => run.wrapUp)),
    withoutMessage: skips(deals.filter((run) => !run.wrapUp)),
  };
}

export type ModelReport = { name: string; deals: number; estimate: Micros; real: Micros; gap: number; inRange: number };

/** Quote against real cost. A result that was counted in two modes was paid for once, so it counts once here. */
export function reportModels(results: Results): ModelReport[] {
  const deals = Object.values(results.runs).filter(isDeal).filter((run) => !run.sameAsFull);
  return [...Map.groupBy(deals, (run) => run.name)].map(([name, runs]) => ({
    name, deals: runs.length,
    estimate: runs.reduce((sum, run) => sum + run.quote.mid, 0),
    real: runs.reduce((sum, run) => sum + run.spent, 0),
    gap: middle(runs.map(gapOf))!,
    inRange: runs.filter((run) => run.spent >= run.quote.low && run.spent <= run.quote.high).length,
  }));
}

/** The tasks where haggling dropped something, in both modes. On the others both are the same deal. */
export type HaggleReport = { dropped: Record<Kind, number>; nothing: number; tasks: number; full: Side; haggled: Side };
/** `total` is scouting, bids and work, as in the first table. */
export type Side = { passed: number; total: Micros; work: Micros; limits: Micros };

export function reportHaggling(results: Results): HaggleReport {
  const pairs = results.tasks.flatMap((task) => {
    const [full, haggled] = [results.runs[runKey(task, 'full')], results.runs[runKey(task, 'haggled')]];
    return isDeal(full) && isDeal(haggled) ? [{ full, haggled, quotes: results.quotes[task]!.spent }] : [];
  });
  const changed = pairs.filter(({ haggled }) => !haggled.sameAsFull);
  const quotes = changed.reduce((sum, pair) => sum + pair.quotes, 0);
  const side = (runs: EvalRun[]): Side => {
    const work = runs.reduce((sum, run) => sum + run.spent, 0);
    return { passed: runs.filter((run) => run.passed).length, total: quotes + work, work, limits: runs.reduce((sum, run) => sum + run.quote.limit, 0) };
  };
  const dropped: Record<Kind, number> = { core: 0, tests: 0, docs: 0, cleanup: 0 };
  for (const { haggled } of changed) for (const { kind } of haggled.dropped) dropped[kind]++;
  return {
    dropped, nothing: pairs.length - changed.length, tasks: changed.length,
    full: side(changed.map(({ full }) => full)), haggled: side(changed.map(({ haggled }) => haggled)),
  };
}

// ---------------------------------------------------------------- the words

const TITLES: Record<Mode, string> = { full: 'Full', haggled: 'Haggled', cheapest: 'Cheapest' };
const DEALS: Record<Mode, string> = { full: 'the whole bid', haggled: 'its own lowest price', cheapest: 'the whole bid' };
const NOUNS: Record<Kind, [string, string]> = { core: ['core item', 'core items'], tests: ['tests item', 'tests items'], docs: ['docs item', 'docs items'], cleanup: ['cleanup item', 'cleanup items'] };

const percent = (gap: number | null) => {
  if (gap === null) return 'no deals';
  const rounded = Math.round(Math.abs(gap) * 100);
  return rounded === 0 ? 'the same' : `${rounded}% ${gap < 0 ? 'less' : 'more'}`;
};
const row = (...cells: Array<string | number>) => `| ${cells.join(' | ')} |`;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

export function markdown(results: Results, file: string): string {
  if (results.dev) throw new Error('These results come from free models at test prices. They never go into the README.');
  if (!isComplete(results)) throw new Error('These results are not complete.');
  const modes = MODES.map((mode) => reportMode(results, mode));
  const across = (label: string, value: (mode: ModeReport) => string | number) => row(label, ...modes.map(value));
  const quotes = results.tasks.reduce((sum, task) => sum + results.quotes[task]!.spent, 0);
  const haggling = reportHaggling(results);
  const dropped = (Object.keys(haggling.dropped) as Kind[]).filter((kind) => haggling.dropped[kind] > 0).map((kind) => plural(haggling.dropped[kind], ...NOUNS[kind]));
  const count = results.tasks.length;
  const failed = results.tasks.filter((task) => MODES.some((mode) => !results.runs[runKey(task, mode)]!.passed));
  const outcome = (task: string, mode: Mode) => {
    const run = results.runs[runKey(task, mode)]!;
    if (!isDeal(run)) return `no deal: ${cell(run.noDeal)}`;
    if (run.passed) return 'passed';
    const why = run.hidden.error ? 'the hidden tests could not run' : `${run.hidden.failed.length} of ${run.hidden.total} hidden tests fail`;
    return `**failed**: ${why}${run.endedEarly ? `. ${cell(run.endedEarly)}` : ''}`;
  };
  const { before, after } = results.usage;
  return [
    ...(results.replaces ? [`All ${count} tasks were run again, because ${results.replaces.why}. The start before, with ${results.replaces.done} of ${count * MODES.length} runs done, is in [${results.replaces.file}](evals/results/${results.replaces.file}).`, ''] : []),
    row('', ...modes.map(({ mode }) => TITLES[mode])),
    row('---', '---', '---', '---'),
    across('Deal', ({ mode, names }) => `${names.join(', ') || 'nobody'}, ${DEALS[mode]}`),
    across('**Tasks passed**', ({ passed, tasks }) => `**${passed} of ${tasks}**`),
    across('Cost per task', ({ total, tasks }) => showExact(Math.ceil(total / tasks))),
    across('Cost per passed task', ({ total, passed }) => (passed === 0 ? 'none passed' : showExact(Math.ceil(total / passed)))),
    across('Times the limit was crossed', ({ crossed }) => crossed),
    across('Calls that cost more than was held for them', ({ misses }) => misses),
    across('Jobs that stopped at the limit', ({ atLimit }) => atLimit),
    across('Real cost against the estimate, middle job', ({ gap }) => percent(gap)),
    across('Jobs that got the "money is short" message', ({ withMessage }) => withMessage.ofJobs),
    across('… and then skipped an agreed item', ({ withMessage }) => `${withMessage.jobs} of ${withMessage.ofJobs}`),
    across('Agreed items skipped after the message', ({ withMessage: { items, ofItems } }) => `${items} of ${ofItems}`),
    across('Agreed items skipped without the message', ({ withoutMessage: { items, ofItems } }) => `${items} of ${ofItems}`),
    '',
    `The cost of a task is scouting, bids and work. Scouting and bids are ${showExact(Math.ceil(quotes / count))} of it on average. All three modes used the same bids, so that part was paid once.`,
    '',
    `**What haggling dropped:** ${dropped.length > 0 ? dropped.join(', ') : 'nothing'}. ${haggling.nothing === 0 ? 'There was something to drop on every task.' : `On ${plural(haggling.nothing, 'task')} there was nothing to drop, so the result of the full deal counts there too.`}`,
    ...compare(haggling),
    '',
    '**Quote against real cost**',
    '',
    row('Model', 'Deals', 'Estimates together', 'Real cost together', 'Middle deal', 'Inside the likely range'),
    row('---', '---', '---', '---', '---', '---'),
    ...reportModels(results).map(({ name, deals, estimate, real, gap, inRange }) => row(name, deals, showExact(estimate), showExact(real), percent(gap), `${inRange} of ${deals}`)),
    '',
    `**Tasks that failed in at least one mode:** ${failed.length === 0 ? 'none.' : `${failed.length} of ${count}.`}`,
    ...(failed.length > 0 ? ['', row('Task', ...MODES.map((mode) => TITLES[mode])), row('---', '---', '---', '---'), ...failed.map((task) => row(`[${task}](evals/tasks/${task}/task.md)`, ...MODES.map((mode) => outcome(task, mode))))] : []),
    '',
    `Made from [${file}](evals/results/${file}), run on ${results.startedAt.slice(0, 10)} with the code of commit \`${results.commit}\`. The prices of every deal are in that file. Our meter counted ${showExact(paidFor(results))}${before !== null && after !== null ? `, and OpenRouter charged ${showExact(Math.round((after - before) * 1_000_000))}` : ''}.`,
  ].join('\n');
}

/** Full against Haggled where they are different deals. */
function compare({ tasks, nothing, full, haggled }: HaggleReport): string[] {
  if (tasks === 0) return [];
  const both = (label: string, value: (side: Side) => string) => row(label, value(full), value(haggled));
  const each = (amount: Micros) => showExact(Math.ceil(amount / tasks));
  return [
    '',
    `**Full against Haggled, only on the ${plural(tasks, 'task')} where something was dropped**${nothing === 0 ? ' (this time, all of them)' : ''}`,
    '',
    row('', 'Full', 'Haggled'),
    row('---', '---', '---'),
    both('**Tasks passed**', ({ passed }) => `**${passed} of ${tasks}**`),
    both('Cost per task', ({ total }) => each(total)),
    both('… of that, the work', ({ work }) => each(work)),
    both('Cost per passed task', ({ total, passed }) => (passed === 0 ? 'none passed' : showExact(Math.ceil(total / passed)))),
    both('Limit per task', ({ limits }) => each(limits)),
  ];
}

export const NOTHING_YET = 'There are no results yet. A full run needs credit on OpenRouter, and this table is only ever made from a results file of paid models.';

/** The newest complete results of paid models, or a sentence that says there are none. */
export function readmeBlock(resultsDir: string): string {
  const latest = loadResults(resultsDir, false).findLast(({ data }) => isComplete(data));
  return latest ? markdown(latest.data, path.basename(latest.file)) : NOTHING_YET;
}

/** Returns true if the README has changed. */
export function writeReadme(resultsDir = RESULTS_DIR, readme = README): boolean {
  const text = fs.readFileSync(readme, 'utf8');
  const [start, end] = [text.indexOf(START), text.indexOf(END)];
  if (start === -1 || end < start) throw new Error(`${readme} has no place for the results. It needs these two lines:\n${START}\n${END}`);
  const next = `${text.slice(0, start + START.length)}\n\n${readmeBlock(resultsDir)}\n\n${text.slice(end)}`;
  if (next !== text) fs.writeFileSync(readme, next);
  return next !== text;
}

if (import.meta.main) console.log(writeReadme() ? 'The table in the README is new.' : 'The table in the README was already right.');
