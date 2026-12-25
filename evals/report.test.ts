import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Kind } from '../packages/core/pricing.ts';
import { tempDir } from '../packages/server/test/helpers.ts';
import { markdown, middle, NOTHING_YET, README, readmeBlock, reportHaggling, reportMode, reportModels, writeReadme } from './report.ts';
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
    'one haggled': run({ ...bad, items: [entry('core', 'not_reported')], dropped: [entry('tests')], quote: { low: 35, mid: 50, high: 80, limit: 100, plan: 50 }, spent: 100, wrapUp: true, endedEarly: 'The next call could cross the limit.' }),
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
    expect(full).toMatchObject({ names: ['Terra'], tasks: 2, passed: 2, total: 20_230, crossed: 0, misses: 0, atLimit: 0 });
    expect(full!.gap).toBeCloseTo((0.5 - 0.2) / 2);
    expect(haggled).toMatchObject({ passed: 1, atLimit: 1, withMessage: { jobs: 1, ofJobs: 1, items: 1, ofItems: 1 }, withoutMessage: { jobs: 0, ofJobs: 1, items: 0, ofItems: 2 } });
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
      full: { passed: 1, total: 10_150, work: 150, limits: 200 }, haggled: { passed: 0, total: 10_100, work: 100, limits: 100 },
    });
    const text = markdown(results(), 'run-1.json');
    expect(text).toContain('**Full against Haggled, only on the 1 task where something was dropped**\n\n|  | Full | Haggled |\n| --- | --- | --- |\n| **Tasks passed** | **1 of 1** | **0 of 1** |');
    expect(text).toContain('| Cost per passed task | $0.0102 | none passed |');
    const everywhere = markdown(results({ tasks: ['one'] }), 'run-1.json');
    expect(everywhere).toContain('There was something to drop on every task.');
    expect(everywhere).toContain('where something was dropped** (this time, all of them)');
    expect(text).not.toContain('all of them');
    const same = results({ tasks: ['two'] });
    expect(reportHaggling(same).tasks).toBe(0);
    expect(markdown(same, 'run-1.json')).not.toContain('Full against Haggled');
  });

  it('shows failed tasks, and where the numbers come from', () => {
    const text = markdown(results(), 'run-1.json');
    expect(text).toContain('| **Tasks passed** | **2 of 2** | **1 of 2** | **1 of 2** |');
    expect(text).toContain('| [one](evals/tasks/one/task.md) | passed | **failed**: 3 of 4 hidden tests fail. The next call could cross the limit. | passed |');
    expect(text).toContain('| [two](evals/tasks/two/task.md) | passed | passed | no deal: It did not send a bid \\| that we can use. |');
    expect(text).toContain('**Tasks that failed in at least one mode:** 2 of 2.');
    expect(text).toContain('**What haggling dropped:** 1 tests item. On 1 task there was nothing to drop');
    expect(text).toContain('Our meter counted $0.0204, and OpenRouter charged $0.0204.');
    expect(text).not.toContain('run again');
    expect(markdown(results({ replaces: { file: 'run-1.json', done: 3, why: 'the meter had a bug' } }), 'run-2.json'))
      .toMatch(/^All 2 tasks were run again, because the meter had a bug\. The start before, with 3 of 6 runs done, is in \[run-1\.json\]/);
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
    expect([middle([3, 1, 2]), middle([4, 1, 2, 3]), middle([])]).toEqual([2, 2.5, null]);
  });
});

it('the README in this repo shows exactly what the results file says', () => {
  expect(fs.readFileSync(README, 'utf8')).toContain(`\n\n${readmeBlock(path.join(import.meta.dirname, 'results'))}\n\n`);
});
