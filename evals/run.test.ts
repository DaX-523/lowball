import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { choicesFor } from '../packages/core/haggle.ts';
import type { Kind } from '../packages/core/pricing.ts';
import { bidFrom, item, pricesOf } from '../packages/core/test/helpers.ts';
import models from '../models.json' with { type: 'json' };
import { tempDir } from '../packages/server/test/helpers.ts';
import { answer, modelList } from '../packages/server/test/replay.ts';
import { chooseDeal, PILOT, runEvals, type EvalOptions } from './run.ts';
import { Budget, isDeal, loadResults, paidBefore, paidFor, type EvalRun, type Results } from './results.ts';

const [cheap, middle] = models.bidders.map((bidder) => bidder.model) as [string, string, string];
const TASKS = path.join(import.meta.dirname, 'tasks');
const BUG = 'ts-stuck-error';
const CENT = 'py-lost-cent';
/** In dollars, for each call. It fits into what the meter holds back for these models. */
const COST = 0.001;
const CHEAP_COST = 0.0001;

/** Plays OpenRouter for whole evals, and counts what it charges. The middle bidder knows every reference fix. The cheap one only reads. */
function provider(options: { kinds?: Kind[]; before?: (call: { role: string; model: string; task: string; turn: number }) => Response | void | Promise<Response | void> } = {}) {
  const calls: string[] = [];
  let charged = 0;
  const titles = fs.readdirSync(TASKS).map((id) => ({ id, title: /^title: (.+)$/m.exec(fs.readFileSync(path.join(TASKS, id, 'task.md'), 'utf8'))![1]! }));
  const fixOf = (id: string) => {
    const dir = path.join(TASKS, id, 'fix');
    return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name)).map((file) => ({ path: path.relative(dir, file), content: fs.readFileSync(file, 'utf8') }));
  };
  const items = (options.kinds ?? ['core', 'tests']).map((kind) => ({ id: kind, title: `The ${kind} part`, kind, steps: 4, outputTokens: 400 }));
  let late = 2;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: modelList() });
    if (url.endsWith('/key')) return Response.json({ data: { usage: 5 + (charged > 0 && late-- > 0 ? charged / (late + 2) : charged) } });
    const body = JSON.parse(String(init!.body));
    const tools: string[] = body.tools.map((tool: any) => tool.function.name);
    const text = JSON.stringify(body.messages);
    const task = titles.find(({ title }) => text.includes(JSON.stringify(title).slice(1, -1)))!.id;
    const role = tools.includes('submit_brief') ? 'scout' : tools.includes('submit_bid') ? 'bid' : 'work';
    const turn = body.messages.filter((message: any) => message.role === 'assistant').length;
    const stopped = await options.before?.({ role, model: body.model, task, turn });
    if (stopped) return stopped;
    calls.push([role, body.model, task, turn].join(' '));
    const cost = body.model === cheap ? CHEAP_COST : COST;
    charged += cost;
    const ids = [...JSON.stringify(body.tools).matchAll(/\\"id\\":\\"(\w+)\\"/g)].map((match) => match[1]);
    const reply =
      role === 'scout' ? answer(body.model, [['submit_brief', { summary: 'A small repo.', stack: 'x', installCommand: 'npm install evil', testCommand: 'wrong', likelyFiles: [], risks: [] }]], { cost })
      : role === 'bid' ? answer(body.model, [['submit_bid', { approach: 'Do it.', risk: 'low', items }]], { cost })
      : turn > 0 ? answer(body.model, [['finish', { summary: 'Done.', items: ids.map((id) => ({ id, status: 'done' })) }]], { cost })
      : body.model === middle ? answer(body.model, fixOf(task).map((file) => ['write_file', file]), { cost })
      : answer(body.model, [['list_files', { path: '.' }]], { cost });
    return Response.json(reply.body);
  }) as typeof globalThis.fetch;
  return { fetch, calls, charged: () => Math.round(charged * 1_000_000), of: (role: string) => calls.filter((call) => call.startsWith(role)) };
}

const refuse = (code: number, message: string) => Response.json({ error: { code, message } }, { status: code });

function setup(fetch: typeof globalThis.fetch, more: Partial<EvalOptions> = {}) {
  const [home, resultsDir] = [tempDir(), path.join(tempDir(), 'results')];
  const said: string[] = [];
  const readme = path.join(tempDir(), 'README.md');
  const options: EvalOptions = {
    sort: 'run', only: [BUG], pilotOnly: false, again: null, limit: 5_000_000, connection: { apiKey: 'sk-or-secret', fetch }, home, resultsDir, readme,
    signal: new AbortController().signal, say: (text) => said.push(text), code: { code: 'one', commit: 'abc1234', clean: true }, waitMs: 0, retryDelayMs: 0, ...more,
  };
  const results = () => loadResults(resultsDir, options.sort).at(-1)!.data;
  const left = () => ['jobs', 'repos', 'open'].flatMap((folder) => (fs.existsSync(path.join(home, folder)) ? fs.readdirSync(path.join(home, folder)) : []));
  return { options, said, results, left, run: (change: Partial<EvalOptions> = {}) => runEvals({ ...options, ...change }) };
}
const outcomes = (results: Results) => Object.fromEntries(Object.entries(results.runs).map(([key, run]) => [key, run.passed]));

// Each one has its own folders and its own provider, so they can run at the same time.
describe.concurrent('the evals', () => {
  it('run three modes on the same bids, and test the work after the agent has stopped', async () => {
    const world = provider();
    const { run, results, left, said } = setup(world.fetch, { only: [BUG, CENT] });
    expect(await run()).toBe(true);
    const all = results();
    expect(outcomes(all)).toEqual(Object.fromEntries([BUG, CENT].flatMap((task) => [[`${task} full`, true], [`${task} haggled`, true], [`${task} cheapest`, false]])));
    // One scout and three bids for each task, no matter how many modes.
    expect([world.of('scout').length, world.of('bid').length, world.of('work').length]).toEqual([2, 6, 12]);

    const [full, haggled, cheapest] = ['full', 'haggled', 'cheapest'].map((mode) => all.runs[`${BUG} ${mode}`] as EvalRun) as [EvalRun, EvalRun, EvalRun];
    expect([full.model, haggled.model, cheapest.model]).toEqual([middle, middle, cheap]);
    expect([full.dropped, haggled.dropped.map(({ kind }) => kind), cheapest.dropped]).toEqual([[], ['tests'], []]);
    expect(haggled.quote.limit).toBeLessThan(full.quote.limit);
    expect(full.hidden.failed).toEqual([]);
    expect(cheapest.hidden.failed.length).toBeGreaterThan(0);
    // The prices of the deal are the prices of the bid, and the most a provider may charge.
    for (const run of [full, haggled, cheapest]) expect(run.prices).toEqual(pricesOf(run.model));
    expect(all.quotes[BUG]!.scout).toEqual({ model: models.scout.model, prices: pricesOf(models.scout.model) });
    for (const bid of all.quotes[BUG]!.bids) expect(bid.prices).toEqual(pricesOf(bid.model));
    expect(full.patch).toContain('src/cache.ts');
    expect(full.patch).not.toContain('lowball_hidden');
    expect(full).toMatchObject({ steps: 2, endedEarly: null, wrapUp: false, misses: 0, own: { after: true }, items: [{ kind: 'core', status: 'done' }, { kind: 'tests', status: 'done' }] });

    // Every call is saved with its size and its cost, so nobody has to guess later which part of a quote was wrong.
    expect(full.calls!.length).toBe(full.steps);
    for (const { bytes, input, output, cost } of full.calls!) expect([bytes > 1_000, input > 0, output > 0, cost]).toEqual([true, true, true, COST]);
    expect(full.calls![1]!.bytes).toBeGreaterThan(full.calls![0]!.bytes);
    expect(Object.values(all.quotes[BUG]!.calls!).map((calls) => calls.length)).toEqual([1, 1, 1, 1]);
    // The first prompt of the full deal is as big as the bid said.
    expect(Math.abs(full.calls![0]!.bytes / all.quotes[BUG]!.bids.find(({ model }) => model === middle)!.startBytes - 1)).toBeLessThan(0.05);

    // What we counted is what was charged, and what OpenRouter says.
    expect(paidFor(all)).toBe(world.charged());
    expect(Math.round((all.usage.after! - all.usage.before!) * 1_000_000)).toBe(world.charged());
    expect(all.open).toEqual({});
    expect(left()).toEqual([]);
    expect(JSON.stringify(all) + said.join()).not.toContain('sk-or-secret');
  });

  it('do not pay twice for the same deal when there is nothing to drop', async () => {
    const world = provider({ kinds: ['core'] });
    const { run, results } = setup(world.fetch);
    expect(await run()).toBe(true);
    expect(world.of('work').length).toBe(4);
    const { [`${BUG} full`]: full, [`${BUG} haggled`]: haggled } = results().runs;
    expect(haggled).toEqual({ ...full, sameAsFull: true });
    expect(paidFor(results())).toBe(world.charged());
  });

  it.each([['the scout', 'scout', 0], ['a bid', 'bid', 0], ['the first call of a job', 'work', 0], ['the middle of a job', 'work', 1]])(
    'carry on after the credit ran out in %s, and pay for nothing twice', async (_where, role, turn) => {
      let credit = true;
      let refused = 0;
      const world = provider({ before: (call) => {
        if (call.role === role && call.turn === turn && (role !== 'bid' || call.model === middle) && refused === 0) credit = false;
        if (credit) return;
        refused++;
        return refuse(402, 'Insufficient credits');
      } });
      const { run, results, said, left } = setup(world.fetch);
      expect(await run()).toBe(false);
      // No use in asking again. Only the bids are asked for at the same time.
      expect(refused).toBeLessThanOrEqual(role === 'bid' ? 3 : 1);
      expect(said.at(-1)).toContain('out of credit');
      expect(paidFor(results())).toBe(world.charged());

      credit = true;
      expect(await run()).toBe(true);
      expect(outcomes(results())).toEqual({ [`${BUG} full`]: true, [`${BUG} haggled`]: true, [`${BUG} cheapest`]: false });
      expect(paidFor(results())).toBe(world.charged());
      // Exactly as many calls as without the break.
      expect([world.of('scout').length, world.of('bid').length, world.of('work').length]).toEqual([1, 3, 6]);
      expect(left()).toEqual([]);
      const calls = world.calls.length;
      expect(await run()).toBe(true);
      expect(world.calls.length).toBe(calls);
    });

  it('use the same file again when a start was refused before anything was paid', async () => {
    let credit = false;
    const world = provider({ kinds: ['core'], before: () => (credit ? undefined : refuse(402, 'Insufficient credits')) });
    const { run, results, options } = setup(world.fetch);
    expect(await run()).toBe(false);
    credit = true;
    expect(await run({ code: { code: 'two', commit: 'def5678', clean: true } })).toBe(true);
    expect(results()).toMatchObject({ commit: 'def5678', replaces: null });
    expect(loadResults(options.resultsDir, 'run').length).toBe(1);
  });

  it('count the full hold of a call that a crash cut off, and carry on from the last step', async () => {
    // A crash leaves the files as they were in the middle of a call. So copy them then, and put them back.
    const crash: { files?: string } = {};
    const { home, resultsDir } = { home: tempDir(), resultsDir: path.join(tempDir(), 'results') };
    const world = provider({ before: ({ role, turn, model }) => {
      if (role !== 'work' || model !== middle || turn !== 1 || crash.files) return;
      crash.files = fs.readFileSync(path.join(resultsDir, 'run-1.json'), 'utf8');
      return refuse(402, 'The computer went off');
    } });
    const { run } = setup(world.fetch, { home, resultsDir });
    expect(await run()).toBe(false);
    fs.writeFileSync(path.join(resultsDir, 'run-1.json'), crash.files!);
    const [held] = Object.values((JSON.parse(crash.files!) as Results).open);
    expect(held!.reserved).toBeGreaterThan(0);

    expect(await run()).toBe(true);
    const all = loadResults(resultsDir, 'run')[0]!.data;
    expect(paidFor(all)).toBe(world.charged() + held!.reserved);
    expect(all.runs[`${BUG} full`]).toMatchObject({ passed: true, spent: 2 * COST * 1_000_000 + held!.reserved });
  });

  it('start a job over when its saved steps are gone, and still count what it cost', async () => {
    let refused = false;
    const world = provider({ before: ({ role, turn }) => {
      if (role !== 'work' || turn !== 1 || refused) return;
      refused = true;
      return refuse(402, 'Insufficient credits');
    } });
    const { options, run, results, left } = setup(world.fetch);
    expect(await run()).toBe(false);
    fs.rmSync(path.join(options.home, 'open'), { recursive: true });
    expect(await run()).toBe(true);
    expect(results().lost).toBe(COST * 1_000_000);
    expect(paidFor(results())).toBe(world.charged());
    expect(left()).toEqual([]);
  });

  it('wait for a busy provider, and ask only the bidder that is missing', async () => {
    let busy = 0;
    const world = provider({ before: ({ role, model }) => (role === 'bid' && model === cheap && busy++ < 4 ? refuse(429, 'Busy') : undefined) });
    const { run } = setup(world.fetch);
    expect(await run()).toBe(true);
    expect(world.of('bid').length).toBe(3);
  });

  it('go on without the strong bidder, because no mode needs it', async () => {
    const world = provider({ before: ({ role, model }) => (role === 'bid' && model.includes('sonnet') ? refuse(429, 'Busy') : undefined) });
    const { run, results } = setup(world.fetch);
    expect(await run()).toBe(true);
    expect(results().quotes[BUG]!.noBid).toMatchObject([{ name: 'Claude Sonnet' }]);
  });

  it('stop between two calls when the user stops them', async () => {
    const stop = new AbortController();
    const world = provider({ before: ({ role, turn }) => { if (role === 'work' && turn === 0) stop.abort(); } });
    const { run, results } = setup(world.fetch, { signal: stop.signal });
    expect(await run()).toBe(false);
    expect(paidFor(results())).toBe(world.charged());
    expect(await run({ signal: new AbortController().signal })).toBe(true);
    expect(world.of('work').length).toBe(6);
    expect(paidFor(results())).toBe(world.charged());
  });

  it('never pass the money limit, and count earlier results too', async () => {
    const world = provider();
    const { run, results, said } = setup(world.fetch, { only: [BUG, CENT], limit: 52_000 });
    expect(await run()).toBe(false);
    expect(said.at(-1)).toContain('There is not enough left');
    expect(paidFor(results())).toBeLessThanOrEqual(52_000);
    const before = world.calls.length;
    // The same money again, for a new start: what was paid before still counts.
    expect(await run({ again: 'a test', limit: paidFor(results()) + 10_000 })).toBe(false);
    expect(world.calls.length).toBe(before);
  });

  it('do the pilot first, and stop there if everything would cost too much', async () => {
    const world = provider({ kinds: ['core'] });
    const { run, results, said } = setup(world.fetch, { only: null, limit: 158_000 });
    expect(await run()).toBe(false);
    expect(Object.keys(results().quotes).sort()).toEqual([...PILOT].sort());
    expect(Object.keys(results().runs).length).toBe(9);
    // One task costs 0.0031 for scouting and bids, 0.002 for the full deal and 0.0002 for the cheapest.
    expect(said.find((line) => line.includes('pilot'))).toContain('All 30 would cost about $0.159.');
    expect(said.at(-1)).toContain('over the limit');
  });

  it('measure one deal of each model, in a file of its own that also counts for the limit', async () => {
    const world = provider();
    const { run, results, options } = setup(world.fetch, { sort: 'measure' });
    expect(await run()).toBe(true);
    expect(Object.keys(results().runs).sort()).toEqual([`${BUG} cheapest`, `${BUG} full`]);
    expect(fs.readdirSync(options.resultsDir)).toEqual(['measure-1.json']);
    expect(fs.existsSync(options.readme)).toBe(false);
    expect(paidBefore(options.resultsDir)).toBe(world.charged());
    const before = world.calls.length;
    expect(await run({ sort: 'run', limit: world.charged() + 10_000 })).toBe(false);
    expect(world.calls.length).toBe(before);
  });

  it('wait out a short limit on requests in the middle of a job', async () => {
    let refused = 0;
    const world = provider({ kinds: ['core'], before: ({ role, turn, model }) => (role === 'work' && turn === 1 && model === middle && refused++ === 0
      ? Response.json({ error: { code: 429, message: 'Rate limit exceeded' } }, { status: 429, headers: { 'x-ratelimit-reset': String(Date.now() + 1_200) } }) : undefined) });
    const { run, results, said } = setup(world.fetch);
    expect(await run()).toBe(true);
    expect(refused).toBe(2);
    expect(said.join()).toMatch(/full: waiting [12] seconds\. A limit on requests is reached\. .*\(Rate limit exceeded\)/);
    expect(paidFor(results())).toBe(world.charged());
  });

  it('leave nothing behind from a start that is replaced', async () => {
    let credit = false;
    const world = provider({ kinds: ['core'], before: ({ role, turn }) => (!credit && role === 'work' && turn === 1 ? refuse(402, 'Insufficient credits') : undefined) });
    const { run, results, left, options } = setup(world.fetch);
    expect(await run()).toBe(false);
    expect(left().length).toBeGreaterThan(0);
    credit = true;
    expect(await run({ again: 'a test', code: { code: 'two', commit: 'def5678', clean: true } })).toBe(true);
    expect(left()).toEqual([]);
    // What the first start paid is still in its file.
    expect(loadResults(options.resultsDir, 'run').reduce((sum, { data }) => sum + paidFor(data), 0)).toBe(world.charged());
    expect(paidFor(results())).toBeLessThan(world.charged());
  });

  it('do not mix the results of two versions of the code', async () => {
    const world = provider({ kinds: ['core'] });
    const { run, results, options } = setup(world.fetch);
    await expect(run({ code: { code: 'one', commit: 'abc1234', clean: false } })).rejects.toThrow('Commit the code');
    expect(await run()).toBe(true);
    const code = { code: 'two', commit: 'def5678', clean: true };
    await expect(run({ code })).rejects.toThrow('have changed since run-1.json');
    expect(await run({ code, again: 'a bug in the meter was fixed' })).toBe(true);
    expect(results()).toMatchObject({ commit: 'def5678', replaces: { file: 'run-1.json', done: 3, why: 'a bug in the meter was fixed' } });
    expect(loadResults(options.resultsDir, 'run').length).toBe(2);
  });
});

describe('the deal of each mode', () => {
  const bid = bidFrom(1, [item('core', 5), item('tests', 4), item('docs', 2)]);
  it('takes the whole bid, or offers the bidder its own lowest price', () => {
    const lowest = Math.min(...choicesFor(bid, []).map((choice) => choice.quote.limit));
    for (const mode of ['full', 'cheapest'] as const) expect(chooseDeal(mode, bid)!.removed).toEqual([]);
    const haggled = chooseDeal('haggled', bid)!;
    expect([haggled.model, haggled.quote.limit]).toEqual([bid.model, lowest]);
    expect(haggled.items.map(({ kind }) => kind)).toEqual(['core']);
    expect(chooseDeal('haggled', bidFrom(1, [item('core', 5)]))!.removed).toEqual([]);
    expect(chooseDeal('full', undefined)).toBeNull();
  });
});

describe('the budget', () => {
  it('waits for money that may come back, and says no when nothing will', async () => {
    const budget = new Budget(100, 20);
    expect(await budget.hold(60)).toBe(true);
    const second = budget.hold(50);
    budget.settle(60, 10);
    expect(await second).toBe(true);
    budget.settle(50, 50);
    expect([budget.spent, await budget.hold(21), await budget.hold(20)]).toEqual([80, false, true]);
    expect(await budget.hold(0, AbortSignal.abort())).toBe(false);
  });
});

it('only deals count as runs that can be compared', () => {
  expect([isDeal(undefined), isDeal({ noDeal: 'x', passed: false })]).toEqual([false, false]);
});
