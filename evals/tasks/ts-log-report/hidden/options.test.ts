import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

const log = path.join(mkdtempSync(path.join(tmpdir(), 'log-')), 'access.txt');
writeFileSync(log, [
  '2026-05-01T10:00:00Z GET / 200 10ms',
  '2026-05-01T10:00:00Z GET / 200 20ms',
  '2026-05-01T10:00:00Z GET /b 200 199ms',
  '2026-05-01T10:00:00Z GET /b 200 200ms',
  '2026-05-01T10:00:00Z GET /a 200 900ms',
].join('\n'));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/cli.ts'), ...args], { encoding: 'utf8' });

const ALL = [
  { path: '/', requests: 2, averageMs: 15 },
  { path: '/b', requests: 2, averageMs: 200 },
  { path: '/a', requests: 1, averageMs: 900 },
];

function refuses(args: string[], problem: string) {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.ok(stderr.includes(problem), stderr);
}

test('--json prints the same rows as JSON', () => {
  assert.deepEqual(JSON.parse(run(log, '--json').stdout), ALL);
  assert.deepEqual(JSON.parse(run('--json', log).stdout), ALL);
});

test('--slow filters the table', () => {
  const { stdout, status } = run('--slow', '150', log);
  assert.equal(status, 0);
  assert.equal(stdout, '     2    200ms  /b\n     1    900ms  /a\n');
});

test('--slow compares the exact average', () => {
  const paths = (ms: string) => JSON.parse(run(log, '--json', '--slow', ms).stdout).map((row: { path: string }) => row.path);
  assert.deepEqual(paths('200'), ['/a']); // /b is 199.5, which prints as 200.
  assert.deepEqual(paths('199.5'), ['/b', '/a']);
  assert.deepEqual(paths('0'), ['/', '/b', '/a']);
  assert.deepEqual(paths('5000'), []);
});

test('refuses unknown options', () => {
  refuses([log, '--foo'], 'Unknown option --foo');
  refuses(['--jsn', log], 'Unknown option --jsn');
});

test('refuses --slow without a number', () => {
  for (const args of [[log, '--slow'], ['--slow', 'fast', log], ['--slow', '-5', log], ['--slow', '', log], ['--slow', '--json', log]]) {
    refuses(args, '--slow needs a number');
  }
});

test('without options nothing has changed', () => {
  assert.equal(run(log).stdout, '     2     15ms  /\n     2    200ms  /b\n     1    900ms  /a\n');
  refuses([], 'Usage');
});
