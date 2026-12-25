import { describe, expect, it } from 'vitest';
import { findGaps, findProblems, type Run, type Runs } from './check.ts';
import { splitTasks } from './split.ts';
import { loadTasks, readHead, readReport } from './tasks.ts';

const run = (own: Run['own'], ...results: Array<[string, boolean]>): Run => ({ own, hidden: new Map(results) });
const good = (): Runs => ({
  before: run('pass', ['a', true], ['b', false], ['c', false]),
  fix: run('pass', ['a', true], ['b', true], ['c', true]),
});
const wrong = run('pass', ['a', false], ['b', true], ['c', true]);
const easy = { level: 'easy' } as const;
const hard = { level: 'hard', kind: 'bug' } as const;
const small = { lines: 60, fixFiles: 1 };
const large = { lines: 2_000, fixFiles: 3 };

describe('a task is refused', () => {
  it.each<[string, Partial<Runs>]>([
    ['the hidden tests pass without the fix', { before: good().fix }],
    ['hidden tests fail after the fix: b', { fix: run('pass', ['a', true], ['b', false], ['c', true]) }],
    ["the repo's own tests fail after the fix", { fix: { ...good().fix, own: 'fail' } }],
    ["the repo's own tests hang without the fix", { before: { ...good().before, own: 'hang' } }],
    ['the hidden tests do not all run before the fix', { before: run('pass', ['lowball_hidden/x.test.ts', false]) }],
    ['the hidden tests accept the wrong answer', { wrong: good().fix }],
  ])('when %s', (problem, change) => {
    expect(findProblems({ ...easy, kind: 'bug' }, { ...good(), ...change }, small)).toEqual([problem]);
  });

  it('when a trap or a refactor has no example of a wrong answer', () => {
    expect(findProblems({ ...easy, kind: 'bug' }, good(), small)).toEqual([]);
    expect(findProblems({ ...easy, kind: 'trap' }, good(), small)).toEqual(['a trap needs an example of a wrong answer']);
    expect(findProblems({ ...easy, kind: 'refactor' }, { ...good(), wrong }, small)).toEqual([]);
  });

  it('when it should be hard and is not', () => {
    expect(findProblems(hard, good(), large)).toEqual([]);
    expect(findProblems(hard, good(), { ...large, lines: 1_999 }).length).toBe(1);
    for (const fixFiles of [2, 7]) expect(findProblems(hard, good(), { ...large, fixFiles }).length).toBe(1);
  });

  it('when it should need the own tests, and they accept the wrong answer', () => {
    const task = { ...hard, needsTests: true } as const;
    expect(findProblems(task, { ...good(), wrong: { ...wrong, own: 'fail' } }, large)).toEqual([]);
    expect(findProblems(task, { ...good(), wrong }, large).length).toBe(1);
    expect(findProblems(task, good(), large).length).toBeGreaterThan(0);
  });
});

it('reads the reports of both test runners', () => {
  const node = `<testsuites>
    <testcase name="works &quot;now&quot;" time="0.1" classname="test"/>
    <testcase name="fails" time="0.1" classname="test" failure="a > b">
      <failure type="testCodeFailure" message="a > b">stack</failure>
    </testcase></testsuites>`;
  expect([...readReport(node)]).toEqual([['works &quot;now&quot;', true], ['fails', false]]);
  const pytest = `<testsuite><testcase classname="t" name="test_a[1]" time="0.0" /><testcase classname="t" name="test_b"><error message="x">y</error></testcase><testcase classname="t" name="test_c"><skipped/></testcase></testsuite>`;
  expect([...readReport(pytest)]).toEqual([['test_a[1]', true], ['test_b', false], ['test_c', false]]);
  expect(readReport('').size).toBe(0);
});

it('refuses a task.md with a mistake in its head', () => {
  const head = (kind: string) => `---\ntitle: T\nkind: ${kind}\nlanguage: python\ntest: pytest\n---\nDo it.\n`;
  expect(readHead(head('bug'), 'x')).toMatchObject({ head: { kind: 'bug' }, body: 'Do it.' });
  expect(() => readHead(head('chore'), 'x')).toThrow('x/task.md');
  expect(() => readHead('Do it.', 'x')).toThrow('no head');
});

it('has the 30 tasks from the spec', async () => {
  const tasks = await loadTasks();
  expect(tasks.length).toBe(30);
  expect(findGaps(tasks)).toEqual([]);
  expect(findGaps(tasks.slice(1)).length).toBeGreaterThan(0);
  await expect(loadTasks(['nope'])).rejects.toThrow('no task called nope');
});

it('splits the tasks into two halves that have no hard repo in common', async () => {
  const tasks = await loadTasks();
  const halves = splitTasks(tasks);
  const count = (half: string, level: string) => tasks.filter((task) => halves[task.id] === half && task.level === level).length;
  expect([count('fit', 'easy'), count('check', 'easy'), count('fit', 'hard'), count('check', 'hard')]).toEqual([10, 10, 5, 5]);
  const bases = (half: string) => new Set(tasks.flatMap(({ id, base }) => (base && halves[id] === half ? [base] : [])));
  expect([...bases('fit')].filter((base) => bases('check').has(base))).toEqual([]);
  // The order in which the tasks are listed does not matter.
  expect(splitTasks(tasks.toReversed())).toEqual(halves);
});
