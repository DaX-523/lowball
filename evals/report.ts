/**
 * npm run evals:readme
 * Writes the results into the README, between two markers. No number there is typed by hand.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { showExact, type Micros } from '../packages/core/money.ts';
import { BID_OUTPUT, LIKELY_BYTES, STEP_FILES, STEP_OUTPUT, STEP_OUTPUT_FILES, STEP_TOKENS, type Kind } from '../packages/core/pricing.ts';
import { dealsOf } from './deals.ts';
import { explain, FIRST_FORMULA, median, PARTS, type Explained, type Part } from './explain.ts';
import { isComplete, isDeal, loadResults, MODES, modesOf, paidFor, RESULTS_DIR, runKey, type EvalRun, type Mode, type Results, type ResultsFile } from './results.ts';

export const README = path.resolve(import.meta.dirname, '../README.md');
const START = '<!-- Made by npm run evals:readme. Do not edit by hand. -->';
const END = '<!-- End of the results -->';

export type ModeReport = {
  mode: Mode;
  /** Everybody who did the work in this mode. That is one model, unless nobody made a deal. */
  names: string[];
  tasks: number;
  passed: number;
  /** Scouting and bids. The same for every mode, because they were paid for once. */
  quotes: Micros;
  work: Micros;
  /** Scouting, bids and work. */
  total: Micros;
  /** What all deals together were allowed to cost. */
  limits: Micros;
  deals: number;
  crossed: number;
  misses: number;
  /** Jobs that ended in a pause, and how many of those were at the limit. */
  paused: number;
  atLimit: number;
  /** The middle one of (real - estimate) / estimate. */
  gap: number | null;
  withMessage: Skips;
  withoutMessage: Skips;
};
/** `jobs` had at least one item skipped, `items` counts them. */
export type Skips = { jobs: number; items: number; ofJobs: number; ofItems: number; atLimit: number };

/** Not done, or nobody said so. A job that ended without `finish` skipped everything. */
const skippedIn = (run: EvalRun) => run.items.filter((item) => item.status !== 'done').length;

function skips(runs: EvalRun[]): Skips {
  return {
    jobs: runs.filter((run) => skippedIn(run) > 0).length, ofJobs: runs.length,
    items: runs.reduce((sum, run) => sum + skippedIn(run), 0), atLimit: runs.filter((run) => run.paused === 'limit').reduce((sum, run) => sum + skippedIn(run), 0), ofItems: runs.reduce((sum, run) => sum + run.items.length, 0),
  };
}

const gapOf = (run: EvalRun) => (run.spent - run.quote.mid) / run.quote.mid;

export function reportMode(results: Results, mode: Mode, tasks = results.tasks): ModeReport {
  const all = tasks.map((task) => results.runs[runKey(task, mode)]!);
  const deals = all.filter(isDeal);
  const quotes = quoteCost(results, tasks);
  const work = deals.reduce((sum, run) => sum + run.spent, 0);
  return {
    mode, names: [...new Set(deals.map((run) => run.name))], tasks: all.length,
    passed: all.filter((run) => run.passed).length,
    quotes, work, total: quotes + work, limits: deals.reduce((sum, run) => sum + run.quote.limit, 0), deals: deals.length,
    crossed: deals.filter((run) => run.spent > run.quote.limit).length,
    misses: deals.reduce((sum, run) => sum + run.misses, 0),
    paused: deals.filter((run) => run.paused).length,
    atLimit: deals.filter((run) => run.paused === 'limit').length,
    gap: deals.length > 0 ? median(deals.map(gapOf)) : null,
    withMessage: skips(deals.filter((run) => run.wrapUp)),
    withoutMessage: skips(deals.filter((run) => !run.wrapUp)),
  };
}

const quoteCost = (results: Results, tasks: string[]): Micros => tasks.reduce((sum, task) => sum + (results.quotes[task]?.spent ?? 0), 0);
const levelOf = (results: Results, task: string) => results.about?.[task]?.level ?? 'easy';
/** The tasks that the price formula was not fitted on. Before there were two halves, nothing was fitted. */
export const unseen = (results: Results): string[] => results.tasks.filter((task) => results.about?.[task]?.half !== 'fit');

export type ModelReport = { name: string; deals: number; estimate: Micros; real: Micros; gap: number; inRange: number; underLimit: number };

/** Quote against real cost. A result that was counted in two modes was paid for once, so it counts once here. */
export function reportModels(results: Results, tasks = results.tasks): ModelReport[] {
  const deals = tasks.flatMap((task) => modesOf(results).map((mode) => results.runs[runKey(task, mode)])).filter(isDeal).filter((run) => !run.sameAsFull);
  return [...Map.groupBy(deals, (run) => run.name)].map(([name, runs]) => ({
    name, deals: runs.length,
    estimate: runs.reduce((sum, run) => sum + run.quote.mid, 0),
    real: runs.reduce((sum, run) => sum + run.spent, 0),
    gap: median(runs.map(gapOf)),
    underLimit: median(runs.map((run) => run.spent / run.quote.limit)),
    inRange: runs.filter((run) => run.spent >= run.quote.low && run.spent <= run.quote.high).length,
  }));
}

/** The tasks where haggling dropped something, in both modes. On the others both are the same deal. */
export type HaggleReport = { dropped: Record<Kind, number>; nothing: number; tasks: number; full: Side; haggled: Side };
/** `total` is scouting, bids and work, as in the first table. */
export type Side = { passed: number; items: number; total: Micros; work: Micros; limits: Micros };

export function reportHaggling(results: Results): HaggleReport {
  const pairs = results.tasks.flatMap((task) => {
    const [full, haggled] = [results.runs[runKey(task, 'full')], results.runs[runKey(task, 'haggled')]];
    return isDeal(full) && isDeal(haggled) ? [{ full, haggled, quotes: results.quotes[task]!.spent }] : [];
  });
  const changed = pairs.filter(({ haggled }) => !haggled.sameAsFull);
  const quotes = changed.reduce((sum, pair) => sum + pair.quotes, 0);
  const side = (runs: EvalRun[]): Side => {
    const work = runs.reduce((sum, run) => sum + run.spent, 0);
    return { passed: runs.filter((run) => run.passed).length, items: runs.reduce((sum, run) => sum + run.items.length, 0), total: quotes + work, work, limits: runs.reduce((sum, run) => sum + run.quote.limit, 0) };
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

/** What the README also tells about: the first complete run, and the run that measured what was wrong with its quotes. */
export type Earlier = { first?: Source | undefined; measured?: Source | undefined };
type Source = { file: string; data: Results };
const link = (file: string) => `[${file}](evals/results/${file})`;

export function markdown(results: Results, file: string, earlier: Earlier = {}): string {
  if (results.dev) throw new Error('These results come from free models at test prices. They never go into the README.');
  if (!isComplete(results)) throw new Error('These results are not complete.');
  const modes = MODES.map((mode) => reportMode(results, mode));
  const across = (label: string, value: (mode: ModeReport) => string | number) => row(label, ...modes.map(value));
  const each = (amount: Micros, count: number) => (count === 0 ? 'none' : showExact(Math.ceil(amount / count)));
  const haggling = reportHaggling(results);
  const count = results.tasks.length;
  const { before, after } = results.usage;
  return [
    ...(results.replaces ? [`All ${count} tasks were run again, because ${results.replaces.why}. The results before are in ${link(results.replaces.file)}.`, ''] : []),
    row('', ...modes.map(({ mode }) => TITLES[mode])),
    row('---', '---', '---', '---'),
    across('Deal', ({ mode, names }) => `${names.join(', ') || 'nobody'}, ${DEALS[mode]}`),
    across('**Tasks passed**', ({ passed, tasks }) => `**${passed} of ${tasks}**`),
    across('Cost per task', ({ total, tasks }) => each(total, tasks)),
    across('… scouting and bids', ({ quotes, tasks }) => each(quotes, tasks)),
    across('… the work', ({ work, tasks }) => each(work, tasks)),
    across('Cost per passed task', ({ total, passed }) => (passed === 0 ? 'none passed' : each(total, passed))),
    across('Times the limit was crossed', ({ crossed }) => crossed),
    across('Calls that cost more than was held for them', ({ misses }) => misses),
    across('Jobs that paused', ({ paused, deals }) => `${paused} of ${deals}`),
    across('… because of the limit', ({ atLimit }) => atLimit),
    across('Jobs that got the "money is short" message', ({ withMessage, deals }) => `${withMessage.ofJobs} of ${deals}`),
    across('… and then skipped an agreed item', ({ withMessage }) => `${withMessage.jobs} of ${withMessage.ofJobs}`),
    across('Agreed items skipped after the message', ({ withMessage: { items, ofItems } }) => `${items} of ${ofItems}`),
    across('… of those, in jobs that stopped at their limit', ({ withMessage: { items, atLimit } }) => `${atLimit} of ${items}`),
    across('Agreed items skipped without the message', ({ withoutMessage: { items, ofItems } }) => `${items} of ${ofItems}`),
    '',
    `All three modes used the same scouting and bids, so that part was paid once. ${doesLess(haggling)}`,
    ...levels(results),
    ...compare(haggling),
    ...accuracy(results),
    ...wrongQuotes(earlier),
    ...failures(results),
    '',
    `Made from ${link(file)}, run on ${results.startedAt.slice(0, 10)} with the code of commit \`${results.commit}\`. Every deal, with its prices${results.about ? ' and the tokens of each call' : ''}, is in that file. Our meter counted ${showExact(paidFor(results))}${before !== null && after !== null ? `, and OpenRouter charged ${showExact(Math.round((after - before) * 1_000_000))}` : ''}.`,
  ].join('\n');
}

/** Haggled looks cheap next to Full. This says why, wherever the two are compared. */
function doesLess({ dropped, tasks, nothing }: HaggleReport): string {
  const what = (Object.keys(dropped) as Kind[]).filter((kind) => dropped[kind] > 0).map((kind) => plural(dropped[kind], ...NOUNS[kind]));
  const same = nothing > 0 ? ` On ${plural(nothing, 'task')} there was nothing to drop, so the result of the full deal counts there too.` : '';
  if (tasks === 0) return `**Haggling dropped nothing.**${same}`;
  return `**Haggled is cheaper partly because it does less:** it dropped ${what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0]} on ${plural(tasks, 'task')}. The hidden tests do not check those.${same}`;
}

/** Easy and hard tasks apart, with the cost of the quote and of the work apart. */
function levels(results: Results): string[] {
  const groups = (['easy', 'hard'] as const).map((level) => ({ level, tasks: results.tasks.filter((task) => levelOf(results, task) === level) })).filter(({ tasks }) => tasks.length > 0);
  if (groups.length < 2) return [];
  return [
    '',
    '**Easy and hard tasks**, cost per task',
    '',
    row('Tasks', 'Mode', 'Passed', 'Scouting and bids', 'Work', 'Together', 'Limit', 'Paused', '"Money is short"'),
    row(...Array.from({ length: 9 }, () => '---')),
    ...groups.flatMap(({ level, tasks }) => MODES.map((mode) => {
      const { passed, quotes, work, total, limits, deals, paused, withMessage } = reportMode(results, mode, tasks);
      const each = (amount: Micros, count = tasks.length) => (count === 0 ? 'no deals' : showExact(Math.ceil(amount / count)));
      return row(`${tasks.length} ${level}`, TITLES[mode], `**${passed} of ${tasks.length}**`, each(quotes), each(work), each(total), each(limits, deals), `${paused} of ${deals}`, `${withMessage.ofJobs} of ${deals}`);
    })),
  ];
}

/** Only on tasks that the formula has not seen, because a formula always looks good on what it was fitted on. */
function accuracy(results: Results): string[] {
  const tasks = unseen(results);
  const models = reportModels(results, tasks);
  const [inside, deals] = [models.reduce((sum, { inRange }) => sum + inRange, 0), models.reduce((sum, model) => sum + model.deals, 0)];
  const which = tasks.length < results.tasks.length
    ? `, only on the ${plural(tasks.length, 'task')} that the price formula was not fitted on` : '';
  return [
    '',
    `**Quote against real cost**${which}`,
    '',
    row('Model', 'Deals', 'Estimates together', 'Real cost together', 'Middle deal', 'Inside the likely range', 'Used of the limit, middle deal'),
    row(...Array.from({ length: 7 }, () => '---')),
    ...models.map(({ name, deals: count, estimate, real, gap, inRange, underLimit }) => row(name, count, showExact(estimate), showExact(real), percent(gap), `${inRange} of ${count}`, `${Math.round(underLimit * 100)}%`)),
    ...(models.length > 0 ? ['', `Together, ${inside} of ${deals} jobs (${Math.round((inside / deals) * 100)}%) cost what the likely range said. The aim was 60%.`] : []),
  ];
}

const ASSUMED: Record<Part, string> = {
  output: 'Tokens written per step', steps: 'Steps', start: 'Tokens in the first prompt', growth: 'Tokens added per step',
};
function whole(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}
const times = (value: number) => `${value.toFixed(1)}x`;

/** What was wrong with the first quotes. The words are fixed, all numbers come from the two files. */
function wrongQuotes({ first, measured }: Earlier): string[] {
  if (!first) return [];
  const deals = Object.values(first.data.runs).filter(isDeal).filter((run) => !run.sameAsFull);
  const inside = deals.filter((run) => run.spent >= run.quote.low && run.spent <= run.quote.high).length;
  const ratio = median(deals.map((run) => run.quote.mid / run.spent));
  return [
    '',
    `**The first quotes were about ${NUMBERS[Math.round(ratio)] ?? Math.round(ratio)} times too high.** In the first full run (${link(first.file)}, ${plural(first.data.tasks.length, 'easy task')}), the estimate of the middle job was ${times(ratio)} its real cost, and only ${inside} of ${deals.length} jobs cost what the likely range said.`,
    ...(measured ? whatWasOff(measured) : []),
  ];
}
const NUMBERS: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four', 5: 'five' };

function whatWasOff({ file, data }: Source): string[] {
  const models: Explained[] = explain(dealsOf(data));
  return [
    '',
    `To find out why, the first formula was measured again on ${data.tasks.length} tasks, with the tokens of every call saved (${link(file)}). For the middle job:`,
    '',
    row('What the formula assumed', ...models.flatMap(({ name }) => [`${name}: assumed`, 'real', 'estimate, if only this had been right'])),
    row(...Array.from({ length: 1 + models.length * 3 }, () => '---')),
    ...PARTS.map((part) => row(ASSUMED[part], ...models.flatMap(({ parts }) => [whole(parts[part].assumed), whole(parts[part].real), times(parts[part].estimate)]))),
    row('**All of it**', ...models.flatMap(({ before, allRight }) => [times(before), '1.0x', times(allRight)])),
    '',
    ...CHANGED,
  ];
}

/** What was changed after that. */
const share = (value: number) => `${Math.round(value * 100)}%`;
const CHANGED = [
  'What changed after that, using only these tasks:',
  '',
  `- **Real sizes where we know them.** The tokens of the first prompt come from the bidder's own count, not from a guess of ${LIKELY_BYTES} bytes per token. A step adds ${STEP_TOKENS} tokens and ${share(STEP_FILES)} of the likely files, instead of ${whole(FIRST_FORMULA.stepTokens)} for every repo.`,
  `- **Less writing.** A step writes ${STEP_OUTPUT} tokens and ${share(STEP_OUTPUT_FILES)} of the likely files, plus ${share(BID_OUTPUT)} of what the bidder announced. Before, it was ${FIRST_FORMULA.stepOutput} plus all of it.`,
  '- **The middle is corrected first.** For each model, the estimate is multiplied by the median of real cost divided by plan. The likely range and the limit are then set around that number, so the limit comes down too.',
];

function failures(results: Results): string[] {
  const failed = results.tasks.filter((task) => MODES.some((mode) => !results.runs[runKey(task, mode)]!.passed));
  const outcome = (task: string, mode: Mode) => {
    const run = results.runs[runKey(task, mode)]!;
    if (!isDeal(run)) return `no deal: ${cell(run.noDeal)}`;
    if (run.passed) return 'passed';
    const why = run.hidden.error ? 'the hidden tests could not run' : `${run.hidden.failed.length} of ${run.hidden.total} hidden tests fail`;
    return `**failed**: ${why}${run.endedEarly ? `. ${cell(run.endedEarly)}` : ''}`;
  };
  return [
    '',
    `**Tasks that failed in at least one mode:** ${failed.length === 0 ? 'none.' : `${failed.length} of ${results.tasks.length}.`}`,
    ...(failed.length > 0 ? ['', row('Task', ...MODES.map((mode) => TITLES[mode])), row('---', '---', '---', '---'), ...failed.map((task) => row(`[${task}](evals/tasks/${task}/task.md)${levelOf(results, task) === 'hard' ? ', hard' : ''}`, ...MODES.map((mode) => outcome(task, mode))))] : []),
  ];
}

/** Full against Haggled where they are different deals. */
function compare(report: HaggleReport): string[] {
  const { tasks, nothing, full, haggled } = report;
  if (tasks === 0) return [];
  const both = (label: string, value: (side: Side) => string) => row(label, value(full), value(haggled));
  const each = (amount: Micros) => showExact(Math.ceil(amount / tasks));
  return [
    '',
    `**Full against Haggled, only on the ${plural(tasks, 'task')} where something was dropped**${nothing === 0 ? ' (this time, all of them)' : ''}. Haggled does less work here, so a lower cost is not the same job for less money.`,
    '',
    row('', 'Full', 'Haggled'),
    row('---', '---', '---'),
    both('**Tasks passed**', ({ passed }) => `**${passed} of ${tasks}**`),
    both('Agreed items', ({ items }) => String(items)),
    both('Cost per task', ({ total }) => each(total)),
    both('… of that, the work', ({ work }) => each(work)),
    both('Work per agreed item', ({ work, items }) => showExact(Math.ceil(work / items))),
    both('Cost per passed task', ({ total, passed }) => (passed === 0 ? 'none passed' : showExact(Math.ceil(total / passed)))),
    both('Limit per task', ({ limits }) => each(limits)),
  ];
}

export const NOTHING_YET = 'There are no results yet. A full run needs credit on OpenRouter, and this table is only ever made from a results file of paid models.';

/** The newest complete results of paid models, or a sentence that says there are none. */
export function readmeBlock(resultsDir: string): string {
  const complete = loadResults(resultsDir, 'run').filter(({ data }) => isComplete(data));
  const latest = complete.at(-1);
  if (!latest) return NOTHING_YET;
  const from = (found: ResultsFile | undefined) => found && { file: path.basename(found.file), data: found.data };
  // The first formula was in use for as long as the results do not say in which half a task is.
  const first = latest.data.about ? complete.find(({ data }) => !data.about) : undefined;
  return markdown(latest.data, path.basename(latest.file), {
    first: from(first), measured: first && from(loadResults(resultsDir, 'measure').find(({ data }) => isComplete(data))),
  });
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
