import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { runTool, type ToolContext } from '../agent/tools.ts';
import { createWorkspace, type Workspace } from '../workspace.ts';
import { makeRepo, tempDir } from './helpers.ts';

let ws: Workspace;
let ctx: ToolContext;
let outside: string;
const use = (name: string, input: unknown) => runTool(ctx, name, input);
const at = (file: string) => path.join(ws.work, file);

beforeAll(async () => {
  const repo = makeRepo({
    'src/app.js': 'const a = 1;\nconst b = 1;\nconst c = 3;\n',
    'src/long.txt': Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n'),
    '.env': 'SECRET=hunter2\n',
    'config/server.pem': 'secret key\n',
    '.npmrc': 'legacy-peer-deps=true\n',
    'sub/.npmrc': '//registry.example.com/:_authToken=abc\n',
    '.gitignore': 'build/\n',
    'image.bin': '\u0000\u0001',
  });
  ({ ws } = await createWorkspace(repo, tempDir()));
  ctx = { ws, items: [{ id: 'job', title: 'x' }], sandbox: { run: () => Promise.reject(new Error('not used')) } };
  outside = tempDir();
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
  fs.symlinkSync(outside, at('link-out'));
  fs.symlinkSync(path.join(outside, 'secret.txt'), at('link-file'));
  fs.symlinkSync(path.join(outside, 'not-there-yet.txt'), at('link-broken'));
  fs.symlinkSync('src', at('link-in'));
  fs.symlinkSync('.env', at('innocent.txt'));
  fs.symlinkSync(ws.gitDir, at('link-git'));
  fs.mkdirSync(at('build'));
  fs.writeFileSync(at('build/out.js'), 'built');
});

describe('paths', () => {
  it.each([
    ['..', 'outside'],
    ['../../etc/passwd', 'outside'],
    ['src/../../x', 'outside'],
    ['/etc/passwd', 'relative'],
    ['link-out/secret.txt', 'link'],
    ['link-out/new.txt', 'link'],
    ['link-file', 'link'],
    ['link-broken', 'broken link'],
    ['link-git/config', 'link'],
    ['.git', 'off limits'],
    ['.git/config', 'off limits'],
    ['.GIT', 'off limits'],
    ['src/.git/hooks/pre-commit', 'off limits'],
    ['.env', 'secrets'],
    ['.ENV', 'secrets'],
    ['.env.local', 'secrets'],
    ['innocent.txt', 'secrets'],
    ['config/server.pem', 'secrets'],
    ['sub/.npmrc', 'secrets'],
    ['a\0b', 'not a path'],
    ['', 'not a path'],
  ])('refuses %j for reading and writing', async (file, why) => {
    for (const result of [
      await use('read_file', { path: file }),
      await use('write_file', { path: file, content: 'x' }),
    ]) {
      expect(result.ok).toBe(false);
      expect(result.output).toContain(why);
    }
    expect(fs.readdirSync(outside)).toEqual(['secret.txt']);
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('outside');
  });

  it('refuses to read files git ignores', async () => {
    expect((await use('read_file', { path: 'build/out.js' })).output).toContain('git ignores');
    expect((await use('edit_file', { path: 'build/out.js', old_text: 'built', new_text: 'x' })).output).toContain('git ignores');
  });

  it('handles names that git could read as patterns', async () => {
    for (const name of [':(top)x.txt', '[a].txt', '*.txt']) {
      expect((await use('write_file', { path: name, content: 'odd' })).ok).toBe(true);
      expect((await use('read_file', { path: name })).output).toBe('1\todd\n');
    }
    expect((await use('list_files', { path: '[a].txt' })).output).toBe('[a].txt');
  });

  it('follows a link that stays inside', async () => {
    expect((await use('read_file', { path: 'link-in/app.js' })).output).toContain('const a = 1;');
  });

  it('shares an .npmrc without a login', async () => {
    expect((await use('read_file', { path: '.npmrc' })).ok).toBe(true);
    expect(ws.hidden.sort()).toEqual(['.env', 'config/server.pem', 'sub/.npmrc']);
  });

  it('does not tell the model where the worktree is on this computer', async () => {
    fs.mkdirSync(at('locked'), { mode: 0o500 });
    const result = await use('write_file', { path: 'locked/new.txt', content: 'x' });
    expect(result).toEqual({ ok: false, output: 'write_file failed: EACCES' });
  });
});

describe('read_file and list_files', () => {
  it('reads at most 400 lines and says where it stopped', async () => {
    const { output } = await use('read_file', { path: 'src/long.txt', start: 11 });
    expect(output.startsWith('11\tline 11\n')).toBe(true);
    expect(output).toContain('410\tline 410\n[Lines 11 to 410 of 1000]');
    expect(output).not.toContain('line 411');
  });

  it('refuses binary files, folders and missing files', async () => {
    expect((await use('read_file', { path: 'image.bin' })).ok).toBe(true); // Valid UTF-8, so harmless.
    fs.writeFileSync(at('photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    expect((await use('read_file', { path: 'photo.jpg' })).output).toContain('not a text file');
    expect((await use('read_file', { path: 'src' })).output).toContain('folder');
    expect((await use('read_file', { path: 'nope.js' })).output).toContain('no file');
  });

  it('does not hang on a named pipe', async () => {
    execFileSync('mkfifo', [at('pipe')]);
    expect((await use('read_file', { path: 'pipe' })).output).toContain('not a regular file');
  });

  it('lists files without ignored or private ones', async () => {
    const files = (await use('list_files', {})).output.split('\n');
    expect(files).toContain('src/app.js');
    for (const hidden of ['.env', 'config/server.pem', 'sub/.npmrc', 'build/out.js']) expect(files).not.toContain(hidden);
  });
});

describe('edit_file and write_file', () => {
  it('refuses text that matches zero times or twice', async () => {
    const before = fs.readFileSync(at('src/app.js'), 'utf8');
    expect((await use('edit_file', { path: 'src/app.js', old_text: 'nope', new_text: 'x' })).output).toContain('not found');
    expect((await use('edit_file', { path: 'src/app.js', old_text: '= 1;', new_text: 'x' })).output).toContain('more than once');
    expect(fs.readFileSync(at('src/app.js'), 'utf8')).toBe(before);
  });

  it('notices matches that overlap', async () => {
    fs.writeFileSync(at('overlap.txt'), 'aaa');
    expect((await use('edit_file', { path: 'overlap.txt', old_text: 'aa', new_text: 'b' })).output).toContain('more than once');
  });

  it('replaces the one match and takes $ signs literally', async () => {
    fs.writeFileSync(at('money.js'), '\ufeffprice = OLD;\r\n');
    expect((await use('edit_file', { path: 'money.js', old_text: 'OLD', new_text: "'$& $1'" })).ok).toBe(true);
    expect(fs.readFileSync(at('money.js'), 'utf8')).toBe("\ufeffprice = '$& $1';\r\n");
  });

  it('creates folders on the way, and refuses more than 200 KB', async () => {
    expect((await use('write_file', { path: 'a/b/c.txt', content: 'hi' })).output).toBe('Created a/b/c.txt (2 bytes).');
    expect((await use('write_file', { path: 'big.txt', content: 'é'.repeat(110_000) })).output).toContain('220000 bytes');
    expect(fs.existsSync(at('big.txt'))).toBe(false);
  });
});

describe('wrong calls', () => {
  it('answers instead of crashing', async () => {
    expect((await use('format_disk', {})).output).toContain('no tool called');
    expect((await use('constructor', {})).output).toContain('no tool called');
    expect((await use('read_file', { file: 'x' })).output).toContain('Wrong input');
    expect((await use('finish', { summary: 'x', items: [] })).output).toContain('Missing: job');
  });
});
