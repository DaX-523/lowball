import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { LanguageModelV4Content, LanguageModelV4GenerateResult } from '@ai-sdk/provider';

export function tempDir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lowball-test-')));
}

export function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** A git repo with these files in its first commit. */
export function makeRepo(files: Record<string, string>): string {
  const repo = path.join(tempDir(), 'repo');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), content);
  }
  gitIn(repo, 'init', '--quiet', '--initial-branch=main');
  gitIn(repo, 'add', '-A', '--force');
  gitIn(repo, 'commit', '--quiet', '-m', 'first');
  return repo;
}

export const samplePath = path.resolve(import.meta.dirname, '../../../samples/session-timeout');

export function sampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of fs.readdirSync(samplePath, { recursive: true, encoding: 'utf8' })) {
    const full = path.join(samplePath, name);
    if (fs.statSync(full).isFile()) files[name] = fs.readFileSync(full, 'utf8');
  }
  return files;
}

/** Every path under a folder with its type, mode and content hash. Two equal snapshots mean "no trace". */
export function snapshot(dir: string): Record<string, string> {
  const seen: Record<string, string> = {};
  for (const name of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    const mode = stat.mode.toString(8);
    if (stat.isSymbolicLink()) seen[name] = `link ${fs.readlinkSync(full)}`;
    else if (stat.isFile()) seen[name] = `file ${mode} ${createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`;
    else seen[name] = `folder ${mode}`;
  }
  return seen;
}

let callId = 0;
export const call = (toolName: string, input: unknown): LanguageModelV4Content => ({
  type: 'tool-call',
  toolCallId: `call-${++callId}`,
  toolName,
  input: typeof input === 'string' ? input : JSON.stringify(input),
});

export const say = (text: string): LanguageModelV4Content => ({ type: 'text', text });

export function reply(content: LanguageModelV4Content[], tokens = 100, cost?: number): LanguageModelV4GenerateResult {
  return {
    content,
    finishReason: { unified: content.some((part) => part.type === 'tool-call') ? 'tool-calls' : 'stop', raw: undefined },
    usage: {
      inputTokens: { total: tokens, noCache: tokens, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
    ...(cost !== undefined && { providerMetadata: { openrouter: { usage: { cost } } } }),
  };
}

export const finish = (id = 'job') => call('finish', { summary: 'Done.', items: [{ id, status: 'done' }] });
