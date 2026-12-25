import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import type { Sandbox } from '../packages/server/sandbox.ts';

const TASKS_DIR = path.join(import.meta.dirname, 'tasks');
/** Larger repos that several tasks share. A task has only the files that differ. */
const BASES_DIR = path.join(import.meta.dirname, 'bases');
const HIDDEN_DIR = 'lowball_hidden';

/** How many tasks of each kind there must be, half of them in each language. */
export const PLAN = {
  easy: { bug: 8, feature: 6, refactor: 3, trap: 3 },
  hard: { bug: 4, feature: 4, refactor: 2, trap: 0 },
} as const;
export type Level = keyof typeof PLAN;
/** What makes a task hard: a repo of this many lines, and a fix in this many files. */
export const HARD = { lines: 2_000, files: [3, 6], needTests: 3 } as const;

const Head = z.strictObject({
  title: z.string().min(1),
  kind: z.enum(['bug', 'feature', 'refactor', 'trap']),
  language: z.enum(['typescript', 'python']),
  /** The repo's own test command. The agent gets it too. */
  test: z.string().min(1),
  /** A larger repo that this task starts from. Only hard tasks have one. */
  base: z.string().regex(/^[a-z]+$/).optional(),
  /** The tempting answer looks right, and only running the repo's own tests shows that it is not. */
  needsTests: z.literal('yes').transform(() => true as const).optional(),
});

export type Task = z.infer<typeof Head> & {
  id: string;
  level: Level;
  dir: string;
  /** What the user would type. */
  job: string;
  /** There is an example of a tempting but wrong answer. The hidden tests must refuse it. */
  hasWrong: boolean;
};

/** Test names, and if each one passed. */
export type Results = Map<string, boolean>;

export async function loadTasks(only: string[] = []): Promise<Task[]> {
  const ids = (await fs.readdir(TASKS_DIR, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const missing = only.filter((id) => !ids.includes(id));
  if (missing.length > 0) throw new Error(`There is no task called ${missing.join(' or ')}`);
  return Promise.all(ids.filter((id) => only.length === 0 || only.includes(id)).map(async (id) => {
    const dir = path.join(TASKS_DIR, id);
    const { head, body } = readHead(await fs.readFile(path.join(dir, 'task.md'), 'utf8'), id);
    const hasWrong = await fs.stat(path.join(dir, 'wrong')).then(() => true, () => false);
    return { ...head, id, level: head.base ? 'hard' : 'easy', dir, job: `${head.title}\n\n${body}`, hasWrong };
  }));
}

/** `task.md` starts with a few `name: value` lines between two lines of `---`. */
export function readHead(text: string, id: string): { head: z.infer<typeof Head>; body: string } {
  const match = /^---\n(.*?)\n---\n(.*)$/s.exec(text);
  if (!match) throw new Error(`${id}/task.md has no head`);
  const values = match[1]!.split('\n').map((line) => /^(\w+): (.+)$/.exec(line)?.slice(1) ?? [line, '']);
  const head = Head.safeParse(Object.fromEntries(values));
  if (!head.success) throw new Error(`${id}/task.md: ${z.prettifyError(head.error)}`);
  return { head: head.data, body: match[2]!.trim() };
}

/** Makes a git repo from the task, with the files of `overlay` on top. The agent only ever sees `repo/`. */
export async function makeTaskRepo(task: Task, target: string, overlay?: 'fix' | 'wrong'): Promise<void> {
  if (task.base) await fs.cp(path.join(BASES_DIR, task.base), target, { recursive: true });
  const own = path.join(task.dir, 'repo');
  // A feature or a refactor can start from the base as it is.
  if (!task.base || await fs.stat(own).then(() => true, () => false)) await fs.cp(own, target, { recursive: true });
  if (overlay) await fs.cp(path.join(task.dir, overlay), target, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Evals', '-c', 'user.email=evals@example.com', ...args], { cwd: target });
  git('init', '--quiet', '--initial-branch=main');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Start');
}

/** All tests here take well under a second, so this only ends tests that hang. */
export const TEST_TIMEOUT = 30_000;
const REPORT = '/tmp/lowball-hidden.xml';
// The options keep settings that an agent left in the repo from changing how these tests run.
const RUN_HIDDEN = {
  typescript: `node --test --test-reporter=junit --test-reporter-destination=${REPORT} ${HIDDEN_DIR}/*.test.ts`,
  python: `python3 -m pytest -q -p no:cacheprovider --noconftest -c /dev/null --rootdir=/work --junitxml=${REPORT} ${HIDDEN_DIR}`,
};

/** Copies the hidden tests in and runs them. Call this only after the agent has stopped. */
export async function runHidden(task: Task, work: string, box: Sandbox, signal?: AbortSignal): Promise<Results> {
  const target = path.join(work, HIDDEN_DIR);
  await fs.rm(target, { recursive: true, force: true });
  await fs.cp(path.join(task.dir, 'hidden'), target, { recursive: true });
  const { output, stopped } = await box.run(`rm -f ${REPORT}; ${RUN_HIDDEN[task.language]}`, { signal, timeoutMs: TEST_TIMEOUT });
  if (stopped) throw new Error(`the hidden tests were stopped (${stopped})`);
  const report = await box.run(['cat', REPORT], { keepBytes: 1024 * 1024, signal });
  if (report.exitCode !== 0) throw new Error(`the hidden tests gave no report:\n${output}`);
  return readReport(report.output);
}

/** Reads a JUnit report. Both test runners can write one. */
export function readReport(xml: string): Results {
  const results: Results = new Map();
  for (const [, attributes, content = ''] of xml.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>(.*?)<\/testcase>)/gs)) {
    const name = /\bname="([^"]*)"/.exec(attributes!)?.[1] ?? '?';
    const passed = !/<(failure|error|skipped)\b/.test(content);
    // Two tests with one name count as one, and it only passes if both do.
    results.set(name, passed && results.get(name) !== false);
  }
  return results;
}
