/** Copies a sample into a new git repo, so there is something safe to run a job on. */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import * as path from 'node:path';

const [target, sample = 'session-timeout'] = process.argv.slice(2);
if (!target || existsSync(target)) {
  console.error('Usage: npm run sample -- <new folder>');
  process.exit(1);
}
cpSync(path.join(import.meta.dirname, sample), target, { recursive: true });
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', ...args], { cwd: target });
git('init', '--quiet', '--initial-branch=main');
git('add', '-A');
git('commit', '--quiet', '-m', 'A small session store');
console.log(`Made a sample repo in ${path.resolve(target)}`);
