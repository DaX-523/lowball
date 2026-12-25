import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Kind } from '../packages/core/pricing.ts';
import { tempDir } from '../packages/server/test/helpers.ts';
import type { CallRecord } from '../packages/server/meter.ts';
import { median } from './explain.ts';
import { markdown, NOTHING_YET, README, readmeBlock, reportHaggling, reportMode, reportModels, writeReadme } from './report.ts';
import { ResultsFile, type EvalRun, type Results, type TaskQuote } from './results.ts';

const entry = (kind: Kind, status = 'done') => ({ title: `The ${kind} part`, kind, status });
const run = (change: Partial<EvalRun> = {}): EvalRun => ({
  model: 'terra', name: 'Terra', items: [entry('core'), entry('tests')], dropped: [], quote: { low: 70, mid: 100, high: 160, limit: 200, plan: 100 }, spent: 90, steps: 5,
  prices: { input: 1, output: 5, raised: [] } as unknown as EvalRun['prices'], endedEarly: null, wrapUp: false, misses: 0, own: { before: false, after: true }, hidden: { passed: 4, total: 4, failed: [] }, passed: true,
  tools: {}, seconds: 1, patch: '', ...change,
});
const bad = { hidden: { passed: 1, total: 4, failed: ['a', 'b', 'c'] }, passed: false };
const quote: TaskQuote = { scout: null, brief: null, message: '', scouted: true, bids: [], noBid: [], spent: 10_000 };

/** Two tasks. On the second one there was nothing to drop. */
const results = (change: Partial<Results> = {}): Results => ({
  dev: false, startedAt: '2026-12-26T10:00:00.000Z', finishedAt: '2026-12-26T10:30:00.000Z', code: 'x', commit: 'abc1234', tasks: ['one', 'two'], replaces: null,
  quotes: { one: quote, two: quote },
  runs: {
    'one full': run({ spent: 150 }),
    'one haggled': run({ ...bad, items: [entry('core', 'not_reported')], dropped: [entry('tests')], quote: { low: 35, mid: 50, high: 80, limit: 100, plan: 50 }, spent: 100, wrapUp: true, paused: 'limit', endedEarly: 'The next call could cross the limit.' }),
    'one cheapest': run({ name: 'Flash', model: 'flash', spent: 50, items: [entry('core'), entry('tests', 'not_done')] }),
    'two full': run({ spent: 80 }),
    'two haggled': run({ spent: 80, sameAsFull: true }),
    'two cheapest': { noDeal: 'It did not send a bid | that we can use.', passed: false },
  },
  open: {}, lost: 0, usage: { before: 1, after: 1.02038 }, ...change,
});

describe('the report', () => {
  it('counts what the spec asks for in each mode', () => {
    const [full, haggled, cheapest] = (['full', 'haggled', 'cheapest'] as const).map((mode) => reportMode(results(), mode));
    expect(full).toMatchObject({ names: ['Terra'], tasks: 2, passed: 2, quotes: 20_000, work: 230, total: 20_230, limits: 400, crossed: 0, misses: 0, paused: 0, atLimit: 0 });
    expect(full!.gap).toBeCloseTo((0.5 - 0.2) / 2);
    expect(haggled).toMatchObject({ passed: 1, paused: 1, atLimit: 1, withMessage: { jobs: 1, ofJobs: 1, items: 1, ofItems: 1 }, withoutMessage: { jobs: 0, ofJobs: 1, items: 0, ofItems: 2 } });
    // A task without a deal is not passed, and its bids were still paid.
    expect(cheapest).toMatchObject({ names: ['Flash'], tasks: 2, passed: 1, total: 20_050, withoutMessage: { jobs: 1, ofJobs: 1, items: 1, ofItems: 2 } });
    const over = results({ runs: { ...results().runs, 'one full': run({ spent: 201, misses: 2 }) } });
    expect(reportMode(over, 'full')).toMatchObject({ crossed: 1, misses: 2 });
  });

  it('compares quote and real cost for each model, and counts what was paid once only once', () => {
    expect(reportModels(results())).toMatchObject([
      { name: 'Terra', deals: 3, estimate: 250, real: 330, inRange: 2, gap: 0.5 },
      { name: 'Flash', deals: 1, estimate: 100, real: 50, inRange: 0, gap: -0.5 },
    ]);
  });

  it('says what haggling dropped, and where there was nothing to drop', () => {
    // Only task one counts in the comparison. On task two both modes are the same deal.
    expect(reportHaggling(results())).toEqual({
      dropped: { core: 0, tests: 1, docs: 0, cleanup: 0 }, nothing: 1, tasks: 1,
      full: { passed: 1, items: 2, total: 10_150, work: 150, limits: 200 }, haggled: { passed: 0, items: 1, total: 10_100, work: 100, limits: 100 },
    });
    const text = markdown(results(), 'run-1.json');
    expect(text).toContain('**Full against Haggled, only on the 1 task where something was dropped**. Haggled does less work here, so a lower cost is not the same job for less money.\n\n|  | Full | Haggled |\n| --- | --- | --- |\n| **Tasks passed** | **1 of 1** | **0 of 1** |');
    expect(text).toContain('| Cost per passed task | $0.0102 | none passed |');
    const everywhere = markdown(results({ tasks: ['one'] }), 'run-1.json');
    expect(everywhere).toContain('**Haggled is cheaper partly because it does less:** it dropped 1 tests item on 1 task.');
    expect(everywhere).not.toContain('nothing to drop');
    expect(everywhere).toContain('where something was dropped** (this time, all of them)');
    expect(text).not.toContain('all of them');
    const same = results({ tasks: ['two'] });
    expect(reportHaggling(same).tasks).toBe(0);
    expect(markdown(same, 'run-1.json')).not.toContain('Full against Haggled');
    expect(markdown(same, 'run-1.json')).toContain('**Haggling dropped nothing.**');
  });

  it('shows failed tasks, and where the numbers come from', () => {
    const text = markdown(results(), 'run-1.json');
    expect(text).toContain('| **Tasks passed** | **2 of 2** | **1 of 2** | **1 of 2** |');
    expect(text).toContain('| [one](evals/tasks/one/task.md) | passed | **failed**: 3 of 4 hidden tests fail. The next call could cross the limit. | passed |');
    expect(text).toContain('| [two](evals/tasks/two/task.md) | passed | passed | no deal: It did not send a bid \\| that we can use. |');
    expect(text).toContain('**Tasks that failed in at least one mode:** 2 of 2.');
    expect(text).toContain('it dropped 1 tests item on 1 task. The hidden tests do not check those. On 1 task there was nothing to drop');
    expect(text).toContain('| Jobs that paused | 0 of 2 | 1 of 2 | 0 of 1 |');
    expect(text).toContain('| … scouting and bids | $0.01 | $0.01 | $0.01 |\n| … the work | $0.0002 | $0.0001 | $0.0001 |');
    expect(text).toContain('Our meter counted $0.0204, and OpenRouter charged $0.0204.');
    expect(text).not.toContain('run again');
    expect(markdown(results({ replaces: { file: 'run-1.json', done: 3, why: 'the meter had a bug' } }), 'run-2.json'))
      .toMatch(/^All 2 tasks were run again, because the meter had a bug\. The results before are in \[run-1\.json\]/);
  });

  it('never uses results from free models, or half of the results', () => {
    expect(() => markdown(results({ dev: true }), 'dev-1.json')).toThrow('free models');
    const { 'one full': _, ...half } = results().runs;
    expect(() => markdown(results({ runs: half }), 'run-1.json')).toThrow('not complete');
    const dir = tempDir();
    new ResultsFile(path.join(dir, 'dev-1.json'), results({ dev: true })).save();
    new ResultsFile(path.join(dir, 'run-2.json'), results({ runs: half })).save();
    expect(readmeBlock(dir)).toBe(NOTHING_YET);
    new ResultsFile(path.join(dir, 'run-1.json'), results()).save();
    expect(readmeBlock(dir)).toContain('[run-1.json]');
  });

  it('changes only its own part of the README', () => {
    const readme = path.join(tempDir(), 'README.md');
    const [start, end] = ['<!-- Made by npm run evals:readme. Do not edit by hand. -->', '<!-- End of the results -->'];
    fs.writeFileSync(readme, `# Top\n\n${start}\nold\n${end}\n\n## Below\n`);
    expect(writeReadme(tempDir(), readme)).toBe(true);
    expect(fs.readFileSync(readme, 'utf8')).toBe(`# Top\n\n${start}\n\n${NOTHING_YET}\n\n${end}\n\n## Below\n`);
    expect(writeReadme(tempDir(), readme)).toBe(false);
    fs.writeFileSync(readme, '# Top\n');
    expect(() => writeReadme(tempDir(), readme)).toThrow('no place for the results');
  });

  it('finds the middle one', () => {
    expect([median([3, 1, 2]), median([4, 1, 2, 3])]).toEqual([2, 2.5]);
  });

  const about: Results['about'] = { one: { level: 'easy', half: 'check' }, two: { level: 'hard', half: 'fit' } };

  it('shows easy and hard tasks apart', () => {
    const text = markdown(results({ about }), 'run-3.json');
    expect(text).toContain('| 1 easy | Haggled | **0 of 1** | $0.01 | $0.0001 | $0.0101 | $0.0001 | 1 of 1 | 1 of 1 |');
    expect(text).toContain('| 1 hard | Cheapest | **0 of 1** | $0.01 | $0.00 | $0.01 | no deals | 0 of 0 | 0 of 0 |');
    expect(markdown(results(), 'run-2.json')).not.toContain('Easy and hard');
  });

  it('judges the quotes only by tasks that the formula was not fitted on', () => {
    // Task two is in the other half, so its deal of Terra is not here.
    const text = markdown(results({ about }), 'run-3.json');
    expect(text).toContain('**Quote against real cost**, only on the 1 task that the price formula was not fitted on');
    expect(text).toContain('| Terra | 2 | $0.0002 | $0.0003 | 75% more | 1 of 2 | 88% |');
    expect(text).toContain('Together, 1 of 3 jobs (33%) cost what the likely range said.');
  });

  it('says what was wrong with the first quotes, with numbers from the files', () => {
    const call = (input: number, cached: number, output: number): CallRecord => ({ bytes: input * 4, input, cached, written: 0, output, thinking: 0, cost: 0 });
    // One step was planned, with 1,500 + 100 tokens in and 400 + 600 out. It took two small ones.
    const model = { model: 'terra', name: 'Terra', voice: 'plain' as const, startBytes: 400, calibration: { middle: 1, low: 0.7, high: 1.6 }, prices: { input: 10, output: 50, cacheRead: 1, cacheWrite: null, raised: [] } };
    const bid = { ...model, approach: '', risk: 'low' as const, items: [{ id: 'a', title: 'The core part', kind: 'core' as const, steps: 1, outputTokens: 600 }] };
    const measured = results({
      tasks: ['one'], modes: ['full'], quotes: { one: { ...quote, bids: [bid], calls: { terra: [call(120, 0, 50)] }, files: [] } },
      runs: { 'one full': run({ items: [entry('core')], prices: model.prices, spent: 0.0132, calls: [call(200, 0, 100), call(400, 200, 100)] }) },
    });
    const text = markdown(results({ about }), 'run-3.json', { first: { file: 'run-2.json', data: results({ tasks: ['one'], runs: { 'one full': run({ spent: 25 }) } }) }, measured: { file: 'measure-1.json', data: measured } });
    expect(text).toContain('**The first quotes were about four times too high.** In the first full run ([run-2.json](evals/results/run-2.json), 1 easy task), the estimate of the middle job was 4.0x its real cost, and only 0 of 1 jobs cost what the likely range said.');
    // Assumed: 1,600 in at 10 and 1,000 out at 50 are 66,000. It really cost 13,200: 400 new and 200 repeated in, 200 out, and rounding.
    expect(text).toContain('| **All of it** | 5.0x | 1.0x | 1.1x |');
    expect(text).toContain('| Steps | 1 | 2 |');
    expect(text).toContain('| Tokens written per step | 1,000 | 100 | 1.6x |');
  });

  it('finds the first formula and the measurement by itself', () => {
    const dir = tempDir();
    new ResultsFile(path.join(dir, 'run-1.json'), results({ runs: {} })).save();
    new ResultsFile(path.join(dir, 'run-2.json'), results()).save();
    expect(readmeBlock(dir)).not.toContain('too high');
    new ResultsFile(path.join(dir, 'run-3.json'), results({ about })).save();
    expect(readmeBlock(dir)).toContain('In the first full run ([run-2.json]');
  });
});

it('the README in this repo shows exactly what the results file says', () => {
  expect(fs.readFileSync(README, 'utf8')).toContain(`\n\n${readmeBlock(path.join(import.meta.dirname, 'results'))}\n\n`);
});
