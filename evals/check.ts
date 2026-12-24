/**
 * npm run evals:check
 * Proves that every task fails before its reference fix and passes after it. No model is used, so
 * this is free. It runs in the same sandbox as real jobs.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { connectDocker, ensureImage, Sandbox } from '../packages/server/sandbox.ts';
import { createWorkspace } from '../packages/server/workspace.ts';
import { loadTasks, makeTaskRepo, PLAN, runHidden, TEST_TIMEOUT, type Results, type Task } from './tasks.ts';

const AT_ONCE = 5;

/** The repo in one state: as the agent gets it, with the reference fix, or with the wrong answer. */
export type State = 'before' | 'fix' | 'wrong';
export type Run = {
  /** The repo's own tests, which the agent can see and run. */
  own: 'pass' | 'fail' | 'hang';
  hidden: Results;
};
export type Runs = { before: Run; fix: Run; wrong?: Run };

const failing = (results: Results) => [...results].filter(([, passed]) => !passed).map(([name]) => name);
const sameTests = (a: Results, b: Results) => a.size === b.size && [...a.keys()].every((name) => b.has(name));

/** What is wrong with a task. An empty list means that it can be used. */
export function findProblems(task: Pick<Task, 'kind'>, { before, fix, wrong }: Runs): string[] {
  const problems: string[] = [];
  const badFix = failing(fix.hidden);
  if (fix.hidden.size < 3) problems.push('there are fewer than 3 hidden tests');
  if (badFix.length > 0) problems.push(`hidden tests fail after the fix: ${badFix.join('; ')}`);
  if (fix.own !== 'pass') problems.push(`the repo's own tests ${fix.own} after the fix`);
  if (before.own === 'hang' || wrong?.own === 'hang') problems.push("the repo's own tests hang without the fix");
  if (failing(before.hidden).length === 0) problems.push('the hidden tests pass without the fix');
  // If a file cannot even be loaded, "it fails" proves nothing about the bug.
  if (!sameTests(before.hidden, fix.hidden)) problems.push('the hidden tests do not all run before the fix');
  if (wrong) {
    if (failing(wrong.hidden).length === 0) problems.push('the hidden tests accept the wrong answer');
    if (!sameTests(wrong.hidden, fix.hidden)) problems.push('the hidden tests do not all run on the wrong answer');
  } else if (task.kind === 'refactor' || task.kind === 'trap') {
    problems.push(`a ${task.kind} needs an example of a wrong answer`);
  }
  return problems;
}

/** Compares the whole set with the plan in the spec. */
export function findGaps(tasks: Array<Pick<Task, 'kind' | 'language'>>): string[] {
  const gaps = Object.entries(PLAN).flatMap(([kind, wanted]) => {
    const found = tasks.filter((task) => task.kind === kind).length;
    return found === wanted ? [] : [`there are ${found} tasks of kind ${kind}, not ${wanted}`];
  });
  const python = tasks.filter((task) => task.language === 'python').length;
  if (python * 2 !== tasks.length) gaps.push(`${python} of ${tasks.length} tasks are in Python, not half`);
  return gaps;
}

async function main(only: string[]): Promise<number> {
  const started = Date.now();
  const tasks = await loadTasks(only);
  const docker = await connectDocker();
  const image = await ensureImage(docker, () => console.log('Building the sandbox image. This happens once.'));
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());

  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'lowball-evals-'));
  const runState = async (task: Task, state: State): Promise<Run> => {
    stop.signal.throwIfAborted();
    const repo = path.join(home, `${task.id}-${state}`);
    await makeTaskRepo(task, repo, state === 'before' ? undefined : state);
    const { ws } = await createWorkspace(repo, home);
    const box = await Sandbox.start(docker, image, ws);
    try {
      const { exitCode, stopped } = await box.run(task.test, { signal: stop.signal, timeoutMs: TEST_TIMEOUT });
      return { own: stopped ? 'hang' : exitCode === 0 ? 'pass' : 'fail', hidden: await runHidden(task, ws.work, box, stop.signal) };
    } finally {
      await box.remove();
    }
  };

  const jobs = tasks.flatMap((task) =>
    (['before', 'fix', ...(task.hasWrong ? ['wrong' as const] : [])] as const).map((state) => ({ task, state })));
  const runs = new Map<string, Run | Error>();
  try {
    const queue = [...jobs];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { task, state } = job;
        runs.set(`${task.id} ${state}`, await runState(task, state).catch((error: Error) => error));
      }
    }));
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
  if (stop.signal.aborted) return 130;

  const count = (run: Run) => `${run.hidden.size - failing(run.hidden).length} of ${run.hidden.size}`;
  const line = (...cells: string[]) => console.log(cells.map((cell, index) => cell.padEnd([22, 10, 12, 18, 10, 11, 0][index] ?? 0)).join('').trimEnd());
  console.log("\nThe repo's own tests before the fix, and how many hidden tests pass in each state:\n");
  line('task', 'kind', 'language', 'own tests before', 'before', 'after fix', 'wrong answer');
  let good = 0;
  for (const task of tasks) {
    const [before, fix, wrong] = (['before', 'fix', 'wrong'] as const).map((state) => runs.get(`${task.id} ${state}`));
    const broken = [before, fix, wrong].find((run) => run instanceof Error);
    if (broken || !before || !fix || before instanceof Error || fix instanceof Error || wrong instanceof Error) {
      line(task.id, task.kind, task.language, `could not run: ${broken instanceof Error ? broken.message : 'unknown'}`);
      continue;
    }
    line(task.id, task.kind, task.language, before.own, count(before), count(fix), wrong ? count(wrong) : '-');
    const problems = findProblems(task, { before, fix, ...(wrong && { wrong }) });
    for (const problem of problems) console.log(`  PROBLEM: ${problem}`);
    if (problems.length === 0) good++;
  }
  const gaps = only.length > 0 ? [] : findGaps(tasks);
  for (const gap of gaps) console.log(`PROBLEM: ${gap}`);
  console.log(`\n${good} of ${tasks.length} tasks fail before their fix and pass after it. ${((Date.now() - started) / 1000).toFixed(0)} seconds.`);
  return good === tasks.length && gaps.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2)).catch((error: Error) => {
    console.error(error.message);
    return 1;
  });
}
