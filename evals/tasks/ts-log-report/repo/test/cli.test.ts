import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import { test } from 'node:test';

const cli = path.join(import.meta.dirname, '../src/cli.ts');
const log = path.join(import.meta.dirname, 'access.txt');
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('prints a table, busiest path first', () => {
  const { stdout, status } = run(log);
  assert.equal(status, 0);
  assert.equal(stdout, '     3     11ms  /\n     2    200ms  /cart\n     1    900ms  /slow\n');
});

test('needs a file', () => {
  const { stderr, status } = run();
  assert.equal(status, 2);
  assert.match(stderr, /Usage/);
});
