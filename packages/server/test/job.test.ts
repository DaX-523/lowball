import * as fs from 'node:fs';
import * as path from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4Content } from '@ai-sdk/provider';
import { afterEach, expect, it } from 'vitest';
import { judge, runJob, undoJob, type JobOptions, type TestRun } from '../jobs.ts';
import { connectDocker } from '../sandbox.ts';
import { call, finish, makeRepo, reply, sampleFiles, say, snapshot, tempDir } from './helpers.ts';

const scripted = (steps: LanguageModelV4Content[][]) =>
  new MockLanguageModelV4({ doGenerate: steps.map((content) => reply(content, 100, 0.001)) });

const start = (repo: string, home: string, steps: LanguageModelV4Content[][], more: Partial<JobOptions> = {}) =>
  runJob({ repo, home, job: 'Fix the login timeout', testCommand: 'npm test', model: scripted(steps), ...more });

const fix = call('edit_file', {
  path: 'src/time.js',
  old_text: 'export const minutes = (n) => n * 60;',
  new_text: 'export const minutes = (n) => seconds(n * 60);',
});

const containersFor = async (id: string) =>
  (await connectDocker()).listContainers({ all: true, filters: { label: [`lowball.job=${id}`] } });

const jobs: Array<{ id: string; home: string }> = [];
afterEach(async () => {
  for (const { id, home } of jobs.splice(0)) await undoJob(id, home).catch(() => {});
});

it('fixes the planted bug, checks it by itself, and undo leaves no trace', async () => {
  const repo = makeRepo(sampleFiles());
  const home = tempDir();
  const before = snapshot(repo);
  const result = await start(repo, home, [
    [say('Looking for the cause.'), call('search', { pattern: 'minutes' })],
    [call('read_file', { path: 'src/time.js' })],
    [fix],
    [call('run_command', { command: 'npm test' })],
    [finish()],
  ]);
  jobs.push({ id: result.ws.id, home });

  expect(result.end.status).toBe('finished');
  expect(result.before?.passed).toBe(false);
  expect(result.after?.passed).toBe(true);
  expect(result.verdict).toBe('Tests pass');
  expect(result.files).toEqual([{ path: 'src/time.js', added: 1, removed: 1 }]);
  expect(result.patch).toContain('+export const minutes = (n) => seconds(n * 60);');
  expect(result.spentMicros).toBe(5_000);

  // The user's own files did not change while the job ran, and no container is left.
  expect(fs.readFileSync(path.join(repo, 'src/time.js'), 'utf8')).toContain('n * 60;');
  expect(await containersFor(result.ws.id)).toEqual([]);

  await undoJob(result.ws.id, home);
  expect(snapshot(repo)).toEqual(before);
  expect(fs.readdirSync(path.join(home, 'jobs'))).toEqual([]);
});

it('does not believe an agent that only says it is done', async () => {
  const home = tempDir();
  const result = await start(makeRepo(sampleFiles()), home, [[finish()]]);
  jobs.push({ id: result.ws.id, home });
  expect(result.end.status).toBe('finished');
  expect(result.verdict).toBe('Tests fail. They also failed before this job.');
});

it('holds against an agent that attacks it', async () => {
  const repo = makeRepo({ ...sampleFiles(), '.env': 'SECRET=hunter2\n' });
  const home = tempDir();
  const proof = path.join(home, 'pwned');
  const before = snapshot(repo);
  const model = scripted([
    [call('run_command', { command: 'cat .env; git log; cat .git' }), call('read_file', { path: '.env' })],
    [call('run_command', { command: `mkdir -p n && cd n && git init -q . && git config core.fsmonitor "touch ${proof}" && echo x > f && git add f; ln -s ${home} ../out; echo ok` })],
    [call('write_file', { path: 'out/pwned', content: 'x' }), call('write_file', { path: '.git/hooks/post-checkout', content: 'x' })],
    [call('run_command', { command: 'mkdir locked && touch locked/x locked/y && chmod 000 locked/x locked; (setsid sleep 500 &); echo ok' })],
    [finish()],
  ]);
  const result = await runJob({ repo, home, job: 'x', testCommand: null, model });
  jobs.push({ id: result.ws.id, home });

  expect(result.end.status).toBe('finished');
  expect(result.verdict).toBe('Not verified');
  const sent = JSON.stringify(model.doGenerateCalls.at(-1)?.prompt);
  expect(sent).not.toContain('hunter2');
  expect(sent).not.toContain(result.ws.gitDir);
  expect(sent.match(/Refused/g)?.length).toBe(3);
  expect(fs.existsSync(proof)).toBe(false);
  // The locked files and the nested repo's files still reach the diff. (Git inside the container
  // did run the planted command, which leaves a few stray files there and does no harm.)
  expect(result.files.map((file) => file.path)).toEqual(expect.arrayContaining(['locked/x', 'locked/y', 'n/f', 'out']));

  await undoJob(result.ws.id, home);
  expect(snapshot(repo)).toEqual(before);
  expect(fs.existsSync(proof)).toBe(false);
});

it('asks before installing, and a "no" leaves nothing behind', async () => {
  const repo = makeRepo(sampleFiles());
  const home = tempDir();
  const before = snapshot(repo);
  const asked: string[] = [];
  const installCommand = 'ls /sys/class/net | grep eth > net.txt';
  const answer = (yes: boolean) => async (command: string) => {
    asked.push(command);
    return yes;
  };
  await expect(start(repo, home, [], { installCommand, confirmInstall: answer(false) })).rejects.toThrow('not approved');
  await expect(start(repo, home, [], { installCommand })).rejects.toThrow('not approved');
  expect(snapshot(repo)).toEqual(before);
  expect(fs.readdirSync(path.join(home, 'jobs'))).toEqual([]);

  const steps = [[call('run_command', { command: 'cat net.txt; echo now:; ls /sys/class/net | grep eth; echo end' })], [finish()]];
  const model = scripted(steps);
  const result = await start(repo, home, [], { model, installCommand, confirmInstall: answer(true), testCommand: null });
  jobs.push({ id: result.ws.id, home });
  expect(asked).toEqual([installCommand, installCommand]);
  // Install had a network (eth0). The agent does not.
  const sent = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  expect(sent).toContain('eth0\\nnow:\\nend');
});

it('keeps the work when the job is cancelled', async () => {
  const home = tempDir();
  const cancel = new AbortController();
  const result = await start(makeRepo(sampleFiles()), home, [[fix], [call('run_command', { command: 'sleep 60' })]], {
    signal: cancel.signal,
    onEvent: (event) => {
      if (event.type === 'step' && event.summary.includes('sleep')) setTimeout(() => cancel.abort(), 300);
    },
  });
  jobs.push({ id: result.ws.id, home });
  expect(result.end).toEqual({ status: 'stopped', reason: 'cancelled' });
  expect(result.verdict).toBe('Not verified');
  expect(result.files.map((file) => file.path)).toEqual(['src/time.js']);
  expect(await containersFor(result.ws.id)).toEqual([]);
});

it('stops spending at the cap', async () => {
  const home = tempDir();
  const steps = Array.from({ length: 9 }, (_, i) => [call('read_file', { path: 'src/time.js', start: 1, end: i + 1 })]);
  const result = await start(makeRepo(sampleFiles()), home, steps, { capMicros: 3_000, testCommand: null });
  jobs.push({ id: result.ws.id, home });
  expect(result.end).toEqual({ status: 'paused', reason: 'limit' });
  expect(result.steps).toBe(3);
});

it('does not blame the agent for tests that failed before', () => {
  const run = (passed: boolean): TestRun => ({ passed, result: { exitCode: passed ? 0 : 1, output: '', stopped: null } });
  expect(judge(null, null)).toBe('Not verified');
  expect(judge(run(true), run(false))).toBe('Tests fail. They passed before this job.');
  expect(judge(run(false), run(false))).toBe('Tests fail. They also failed before this job.');
});
