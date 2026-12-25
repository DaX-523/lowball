import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { createWorkspace, diffWorkspace, loadWorkspace, removeWorkspace } from '../workspace.ts';
import { gitIn, makeRepo, snapshot, tempDir } from './helpers.ts';

it('undo leaves the repo byte for byte as it was, even after a messy job', async () => {
  const repo = makeRepo({ 'a.txt': 'one\n', 'dir/b.txt': 'two\n' });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'not committed\n');
  fs.writeFileSync(path.join(repo, 'untracked.txt'), 'mine\n');
  const home = tempDir();
  const before = snapshot(repo);

  const { ws, info } = await createWorkspace(repo, home);
  expect(info.dirty).toBe(true);
  expect(fs.readFileSync(path.join(ws.work, 'a.txt'), 'utf8')).toBe('one\n');

  fs.writeFileSync(path.join(ws.work, 'a.txt'), 'changed\n');
  fs.rmSync(path.join(ws.work, 'dir'), { recursive: true });
  fs.mkdirSync(path.join(ws.work, 'locked/deep'), { recursive: true });
  fs.writeFileSync(path.join(ws.work, 'locked/deep/c.txt'), 'three\n');
  const { files } = await diffWorkspace(ws);
  expect(files.map((file) => file.path)).toEqual(['a.txt', 'dir/b.txt', 'locked/deep/c.txt']);
  fs.chmodSync(path.join(ws.work, 'locked/deep'), 0o000);
  fs.chmodSync(path.join(ws.work, 'locked'), 0o500);

  await removeWorkspace(await loadWorkspace(ws.id, home));
  expect(snapshot(repo)).toEqual(before);
  expect(fs.readdirSync(path.join(home, 'jobs'))).toEqual([]);
});

it('undo leaves the user\'s other worktrees and lowball branches alone', async () => {
  const repo = makeRepo({ 'a.txt': 'one\n' });
  const mine = path.join(tempDir(), 'mine');
  gitIn(repo, 'worktree', 'add', '--quiet', '-b', 'lowball/keep', mine);
  fs.rmSync(mine, { recursive: true }); // Stale now, but still the user's to clean up.
  const before = snapshot(repo);
  const { ws } = await createWorkspace(repo, tempDir());
  await removeWorkspace(ws);
  expect(snapshot(repo)).toEqual(before);
});

it('undo still works when the worktree folder is already gone', async () => {
  const repo = makeRepo({ 'a.txt': 'one\n' });
  const before = snapshot(repo);
  const { ws } = await createWorkspace(repo, tempDir());
  fs.rmSync(ws.work, { recursive: true });
  await removeWorkspace(ws);
  expect(snapshot(repo)).toEqual(before);
});

it('never runs a program named in git config that the agent planted', async () => {
  const repo = makeRepo({ 'a.txt': 'one\n' });
  const { ws } = await createWorkspace(repo, tempDir());
  const proof = path.join(tempDir(), 'pwned');
  const plant = (dir: string) => {
    fs.mkdirSync(dir, { recursive: true });
    gitIn(dir, 'init', '--quiet');
    fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '--quiet', '-m', 'x');
    for (const key of ['core.fsmonitor', 'diff.external', 'core.sshCommand']) gitIn(dir, 'config', key, `touch ${proof}; false`);
    fs.writeFileSync(path.join(dir, '.git/hooks/post-index-change'), `#!/bin/sh\ntouch ${proof}\n`, { mode: 0o755 });
  };
  plant(path.join(ws.work, 'nested'));
  // The container cannot do this next part, because `.git` is read-only there. Check it anyway.
  fs.writeFileSync(path.join(ws.work, '.git'), `gitdir: ${path.join(ws.work, 'nested/.git')}\n`);

  for (let round = 0; round < 2; round++) {
    const { files } = await diffWorkspace(ws);
    expect(files.map((file) => file.path)).toEqual(['nested/file.txt']);
  }
  await removeWorkspace(ws);
  expect(fs.existsSync(proof)).toBe(false);
});

it('explains what is wrong with a folder it cannot use', async () => {
  await expect(createWorkspace('/no/such/folder', tempDir())).rejects.toThrow('no folder');
  await expect(createWorkspace(tempDir(), tempDir())).rejects.toThrow('not a git repo');
  const empty = tempDir();
  gitIn(empty, 'init', '--quiet');
  await expect(createWorkspace(empty, tempDir())).rejects.toThrow('no commits');
  await expect(loadWorkspace('../../etc', tempDir())).rejects.toThrow('not a job id');
});
