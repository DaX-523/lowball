import * as fs from 'node:fs';
import * as path from 'node:path';
import type Docker from 'dockerode';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runTool, type ToolContext } from '../agent/tools.ts';
import { connectDocker, ensureImage, HeadTail, removeContainers, Sandbox } from '../sandbox.ts';
import { createWorkspace, type Workspace } from '../workspace.ts';
import { makeRepo, tempDir } from './helpers.ts';

let docker: Docker;
let ws: Workspace;
let box: Sandbox;
let ctx: ToolContext;

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY ??= 'test-key-that-must-not-leak';
  docker = await connectDocker();
  const image = await ensureImage(docker);
  const repo = makeRepo({
    'a.txt': 'needle one\n',
    '.env': 'SECRET=hunter2\n',
    '.gitignore': 'build/\n',
    '.github/ci.yml': 'needle two\n',
    'many.txt': 'match\n'.repeat(250),
  });
  ({ ws } = await createWorkspace(repo, tempDir()));
  box = await Sandbox.start(docker, image, ws);
  ctx = { ws, sandbox: box, items: [] };
});

afterAll(async () => {
  if (ws) await removeContainers(docker, ws.id);
});

const sh = async (command: string) => (await box.run(command)).output.trim();

it('has no network, no special powers and no root', async () => {
  // Docker Desktop lists unused tunnel devices in every container, so look for a real card and a route.
  expect((await sh('ls /sys/class/net')).split('\n')).not.toContain('eth0');
  expect((await sh('cat /proc/net/route')).split('\n').length).toBe(1);
  expect((await box.run('timeout 5 bash -c "echo > /dev/tcp/1.1.1.1/443"')).exitCode).not.toBe(0);
  expect(await sh('id -u')).toBe(String(process.getuid?.()));
  expect(await sh('grep -E "^(CapEff|CapBnd|NoNewPrivs)" /proc/self/status | tr -s "[:space:]" " "')).toBe(
    'CapEff: 0000000000000000 CapBnd: 0000000000000000 NoNewPrivs: 1',
  );
  expect(await sh('cat /sys/fs/cgroup/pids.max /sys/fs/cgroup/memory.max /sys/fs/cgroup/cpu.max')).toBe('256\n2147483648\n200000 100000');
});

it('sees neither the host environment nor the key', async () => {
  const env = await sh('env; cat /proc/1/environ | tr "\\0" "\\n"');
  expect(env).not.toContain(process.env.OPENROUTER_API_KEY);
  expect(env).not.toMatch(/OPENROUTER|\/Users\//);
});

it('shows private files as empty and does not let the agent change where git looks', async () => {
  expect(await sh('wc -c < .env')).toBe('0');
  for (const command of ['echo x > .env', 'rm -f .env', 'rm -f .git', 'echo "gitdir: /tmp" > .git', 'mv .git old']) {
    expect((await box.run(command)).exitCode, command).not.toBe(0);
  }
  expect(fs.readFileSync(path.join(ws.work, '.env'), 'utf8')).toBe('SECRET=hunter2\n');
  expect(fs.readFileSync(path.join(ws.work, '.git'), 'utf8')).toContain(ws.gitDir);
});

it('writes files that belong to the user', async () => {
  await sh('echo made > made.txt');
  expect(fs.statSync(path.join(ws.work, 'made.txt')).uid).toBe(process.getuid?.());
});

it('kills what a command leaves behind, and does not wait for it', async () => {
  const started = Date.now();
  const command = 'for i in 1 2 3; do (setsid sh -c "while :; do date +%N > tick.txt; sleep 0.05; done" &) ; done; sleep 0.3; echo started';
  expect(await sh(command)).toBe('started');
  expect(Date.now() - started).toBeLessThan(10_000);
  const tick = fs.readFileSync(path.join(ws.work, 'tick.txt'), 'utf8');
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(fs.readFileSync(path.join(ws.work, 'tick.txt'), 'utf8')).toBe(tick);
});

it('recovers when a command uses up every process', async () => {
  // With sh, because bash waits longer and longer before it admits it cannot start a process.
  const full = await box.run(['sh', '-c', 'for i in $(seq 400); do sleep 1000 & done']);
  expect(full.output).toContain('Cannot fork');
  expect(await sh('echo fine')).toBe('fine');
});

it('stops a command at its time limit, or when the job is cancelled', async () => {
  expect(await box.run('echo begin; sleep 60', { timeoutMs: 1_000 })).toEqual({ exitCode: null, output: 'begin\n', stopped: 'timeout' });
  const result = box.run('sleep 60', { signal: AbortSignal.timeout(500) });
  expect((await result).stopped).toBe('cancelled');
  // Closing its own output must not make a command look finished.
  expect((await box.run('exec >&- 2>&-; sleep 60', { timeoutMs: 1_000 })).stopped).toBe('timeout');
});

it('cuts long output in the middle and says how much', async () => {
  const { output } = await box.run('printf START; head -c 5000000 /dev/zero | tr "\\0" x; printf END; exit 3');
  expect(output.length).toBeLessThan(8_300);
  expect(output.startsWith('START')).toBe(true);
  expect(output.endsWith('END')).toBe(true);
  expect(output).toContain(`[... ${5_000_008 - 8_192} bytes cut ...]`);

  const small = new HeadTail(4);
  for (const chunk of ['ab', 'cdef', 'gh']) small.push(Buffer.from(chunk));
  expect(small.toString()).toBe('abcdefgh');
});

it('reports the exit code to the model', async () => {
  expect(await runTool(ctx, 'run_command', { command: 'echo oops >&2; exit 7' })).toEqual({ ok: true, output: 'Exit code 7.\noops\n' });
});

it('searches with limits, and never as shell text', async () => {
  const search = async (pattern: string, where?: string) => (await runTool(ctx, 'search', { pattern, path: where })).output;
  expect((await search('needle')).split('\n')).toEqual(['.github/ci.yml:1:needle two', 'a.txt:1:needle one']);
  expect(await search('hunter2')).toBe('No matches.');
  expect(await search('$(touch pwned); `touch pwned`')).not.toContain('pwned:');
  expect(fs.existsSync(path.join(ws.work, 'pwned'))).toBe(false);
  expect(await search('--files')).toBe('No matches.');
  const many = (await search('match', 'many.txt')).split('\n');
  expect(many.length).toBe(101);
  expect(many.at(-1)).toContain('More than 100 matches');
  expect(await search('(')).toContain('Search failed');
  expect(await search('x', '../..')).toContain('Refused');
});
