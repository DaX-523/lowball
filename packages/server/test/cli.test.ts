import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../cli.ts';
import { lineUp } from '../models.ts';
import { recordTo, type Recorded } from '../openrouter.ts';
import { connectDocker } from '../sandbox.ts';
import { makeRepo, sampleFiles, snapshot, tempDir } from './helpers.ts';
import { answer, bookOf, busy, fakeOpenRouter, recording } from './replay.ts';

const { scout, bidders } = lineUp(bookOf(), true);
const [cheap, middle, strong] = bidders.map((bidder) => bidder.model) as [string, string, string];

const items = [
  { id: 'fix', title: 'Fix the session timeout', kind: 'core', steps: 5, outputTokens: 300 },
  { id: 'tests', title: 'Add a test for hours()', kind: 'tests', steps: 3, outputTokens: 700 },
  { id: 'docs', title: 'Explain the units in the README', kind: 'docs', steps: 2, outputTokens: 300 },
];
const bid = { approach: 'Fix the unit in minutes().', risk: 'low', items };
const brief = {
  summary: 'minutes() forgets to turn seconds into milliseconds.', stack: 'JavaScript, node:test',
  installCommand: null, testCommand: 'npm test', likelyFiles: ['src/time.js', 'src/store.js'], risks: [],
};
const fix = { path: 'src/time.js', old_text: 'export const minutes = (n) => n * 60;', new_text: 'export const minutes = (n) => seconds(n * 60);' };

const quoting = [
  answer(scout.model, [['read_file', { path: 'src/time.js' }], ['search', { pattern: 'minutes' }]]),
  answer(scout.model, [['submit_brief', brief]]),
  ...[cheap, middle, strong].map((model) => answer(model, [['submit_bid', bid]])),
];
const doneWith = (ids: string[]) => ['finish', { summary: 'Fixed the unit.', items: ids.map((id) => ({ id, status: 'done' })) }] as [string, unknown];
const working = (model: string, ids: string[]) => [
  answer(model, [['edit_file', fix]], { in: 3_000 }),
  answer(model, [['run_command', { command: 'npm test' }]], { in: 3_300 }),
  answer(model, [doneWith(ids)], { in: 3_600 }),
];

/** Plays a user who types these lines, in the real sandbox. Only OpenRouter is fake. */
async function play(lines: string[], replies: Recorded[], more: { args?: string[]; dev?: boolean; remaining?: number; repo?: string; home?: string; env?: Record<string, string> } = {}) {
  const repo = more.repo ?? makeRepo(sampleFiles());
  const home = more.home ?? tempDir();
  const before = snapshot(repo);
  const fake = fakeOpenRouter(replies, { remaining: more.remaining ?? 50 });
  const typed = [...lines];
  let out = '';
  const print = (text: string) => { out += `${text}\n`; };
  const code = await main(['run', '--repo', repo, '--job', 'Users are logged out after a few seconds', ...(more.args ?? [])], {
    env: { OPENROUTER_API_KEY: 'sk-or-secret', ...(more.dev !== false && { LOWBALL_DEV: '1' }), ...more.env },
    home, print, fetch: fake.fetch, retryDelayMs: 0,
    ask: async (question) => {
      const line = typed.shift() ?? null;
      print(`${question}${line ?? ''}`);
      return line;
    },
  });
  expect(out).not.toContain('sk-or-secret');
  const jobs = fs.existsSync(path.join(home, 'jobs')) ? fs.readdirSync(path.join(home, 'jobs')) : [];
  return { code, out, home, repo, jobs, sent: fake.sent, unused: fake.left(), untouched: () => expect(snapshot(repo)).toEqual(before) };
}

const amount = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1]);

describe('haggling in the command line', () => {
  it('goes from scout to receipt, with a lock, a refused offer and a counter-offer', async () => {
    const first = await play(['quit'], quoting);
    const asking = amount(first.out, /2 {2}Flint[^\n]*\n {3}Limit \$(\d+\.\d+)/);
    expect(asking).toBeGreaterThan(0.02);

    const { out, code, sent, unused, untouched, jobs } = await play(
      ['lock tests', 'offer 2 0.01', `offer 2 ${(asking - 0.001).toFixed(4)}`, 'take', 'y'],
      [...quoting, ...working(middle, ['fix', 'tests'])],
    );
    expect(code).toBe(0);
    expect(unused).toBe(0);
    expect(out).toContain('Locked: tests.');
    expect(out).toMatch(/Flint \(for GPT-6.1 Terra\): "I can't do it for \$0.01/);
    expect(out).toContain('Left out: explain the units in the README.');
    expect(out).toMatch(/Your move \(1 offer left\)/);
    expect(out).toContain('Not included: Explain the units in the README');
    expect(out).toContain('Tests before: fail');
    expect(out).toContain('+export const minutes = (n) => seconds(n * 60);');
    expect(out).toContain('[done] Fix the session timeout');
    expect(out).toContain('[not included] Explain the units in the README');
    expect(out).toContain('Tests: fail before, pass after. Tests pass.');
    expect(out).toContain('Tools used: edit_file 1, run_command 1, finish 1');

    // The agent gets the agreed items, the brief and the likely files, and knows what not to do.
    const worker = sent.filter((body) => body.model === middle)[1]!;
    const prompt = JSON.stringify(worker.messages);
    expect(prompt).toContain('# Not included');
    expect(prompt).toContain('export const minutes');
    expect(prompt).toContain('minutes() forgets');
    const finishTool = worker.tools.find((tool: any) => tool.function.name === 'finish');
    expect(finishTool.function.description).toContain('"items":[{"id":"fix","status":"done"');

    // "y" at the end was "Undo everything?".
    untouched();
    expect(jobs).toEqual([]);
  });

  it('calls no model while the user haggles, and allows 3 offers', async () => {
    const { out, sent, untouched, jobs } = await play(
      ['take', 'offer 9 1', 'offer 1 x', 'lock core', 'offer 1 0.001', 'offer 2 0.001', 'offer 3 0.001', 'offer 3 0.002', 'bids', 'quit'], quoting);
    expect(sent.length).toBe(quoting.length);
    expect(out).toContain('There is no counter-offer yet');
    expect(out).toContain('The core item always stays');
    expect(out).toContain('You have made your 3 offers');
    expect(out).toContain('No deal. Your repo is as it was.');
    untouched();
    expect(jobs).toEqual([]);
  });

  it('marks every price as a test price in dev mode, and none outside it', async () => {
    const dev = await play(['offer 3 0.03', 'quit'], quoting);
    const prices = dev.out.split('\n').filter((line) => /\$\d/.test(line) && !line.includes('Your move'));
    expect(prices.length).toBeGreaterThan(6);
    for (const line of prices) expect(line).toContain('[test prices]');
    expect(dev.out).toContain('nothing is charged');

    const paid = lineUp(bookOf(), false);
    const real = [
      answer(paid.scout.model, [['submit_brief', brief]], { cost: 0.001 }),
      ...paid.bidders.map(({ model }) => answer(model, [['submit_bid', bid]], { cost: 0.004 })),
    ];
    const { out } = await play(['quit'], real, { dev: false });
    expect(out).not.toContain('test price');
    expect(out).toContain('Scouting and bids cost $0.02.');
  });

  it('stops cleanly when there is nobody to answer, or no usable brief', async () => {
    const nobody = await play([], quoting);
    expect(nobody.out).toContain('No deal.');
    nobody.untouched();
    const repo = makeRepo(sampleFiles());
    const before = snapshot(repo);
    const useless = [answer(scout.model, [], { text: 'Hello' }), answer(scout.model, [], { text: 'Bye' })];
    await expect(play([], useless, { repo })).rejects.toThrow('did not send a brief that we can use');
    expect(snapshot(repo)).toEqual(before);
  });

  it('warns when few free requests are left', async () => {
    expect((await play(['quit'], quoting, { remaining: 24 })).out).toContain('Warning: that is under 25');
    const enough = (await play(['quit'], quoting, { remaining: 25 })).out;
    expect(enough).toContain('Free requests left today: 25 of 50.');
    expect(enough).not.toContain('Warning');
  });
});

describe('the paid run of 25 Dec 2026, on DeepSeek', () => {
  const paid = recording('paid-deepseek');
  const model = 'deepseek/deepseek-v4.1-flash-1214';
  const job = (cap: string, lines: string[]) => play(lines, paid, { dev: false, args: ['--model', model, '--cap', cap] });

  it('gives the same total as the usage that OpenRouter reported for the key', async () => {
    /** From GET /api/v1/key, before and after the run. */
    const reported = 0.000595302;
    const costs = paid.map((reply) => (reply.body as { usage: { cost: number } }).usage.cost);
    expect(costs.reduce((a, b) => a + b, 0)).toBeCloseTo(reported, 9);

    const { out, unused, untouched } = await job('0.05', ['take 1', 'y']);
    expect(unused).toBe(0);
    expect(out).not.toContain('test price');
    expect(out).toContain('Tests: fail before, pass after. Tests pass.');
    expect(out).toContain('Tools used: list_files 1, read_file 6, edit_file 1, write_file 1, run_command 1, finish 1');
    // Rounded up at every call, so at most one micro-dollar a call above the real total.
    expect(out).toMatch(/Total +\$0\.0006\n/);
    untouched();
  });

  it('cannot make a deal that does not fit in the cap', async () => {
    const { out, untouched } = await job('0.001', ['take 1', 'quit']);
    expect(out).toContain('of your cap is left. Take less.');
    expect(out).toContain('No deal.');
    untouched();
  });

  it('adding money at a pause cannot get around the cap', async () => {
    const { out, untouched } = await play(['add 0.03', 'keep', 'y'], paid.slice(3), { dev: false, args: ['--model', model, '--limit', '0.0004', '--cap', '0.02', '--test', 'npm test'] });
    expect(out).toContain('Paused.');
    expect(out).toMatch(/That can cost up to \$0\.030\d, and only \$0\.0\d+ of your cap is left/);
    untouched();
    await expect(play([], [], { dev: false, args: ['--model', model, '--limit', '0.05', '--cap', '0.02'] })).rejects.toThrow('--limit $0.05 is more than --cap $0.02');
  });

  it('a third paid job in 24 hours does not start, and asks no model', async () => {
    const home = tempDir();
    const again = () => play(['quit'], paid.slice(0, 3), { dev: false, args: ['--model', model], home });
    await again();
    await again();
    await expect(again()).rejects.toThrow('You can start 2 paid jobs in 24 hours, and that is used up.');
    // Free models are not part of it, and a repo that cannot be used does not count.
    const { code } = await play(['quit'], quoting, { home });
    expect(code).toBe(0);
  });

  it('a limit above the money that is left for today does not start a job', async () => {
    const { home, jobs } = await play(['quit'], paid.slice(0, 3), { dev: false, args: ['--model', model] });
    expect(jobs).toEqual([]);
    const tooMuch = () => play([], [], { dev: false, home, args: ['--model', model, '--limit', '0.05'], env: { LOWBALL_DAY_LIMIT: '0.05' } });
    await expect(tooMuch()).rejects.toThrow(/This can cost up to \$0\.05, and only \$0\.049\d is left of your limit of \$0\.05 for 24 hours/);
  });
});

describe('pauses in the command line', () => {
  const tiny = ['--limit', '0.012', '--test', 'npm test'];

  it('a tiny limit pauses the job, and added money lets it finish', async () => {
    const { out, unused, untouched } = await play(['add', 'add 0.05', 'y'], working(middle, ['job']), { args: tiny });
    expect(out).toMatch(/Paused\. Spent \$0\.0\d{3} of \$0\.0120\./);
    expect(out).toContain('The next call could cross the limit, so nothing more was sent.');
    expect(out).toContain('Type "add 0.05", "keep" or "undo".');
    expect(out).toContain('Tests: fail before, pass after. Tests pass.');
    expect(unused).toBe(0);
    untouched();
  });

  it('undo at a pause leaves no trace, and keep goes to the receipt', async () => {
    const undone = await play(['undo'], working(middle, ['job']), { args: tiny });
    expect(undone.out).toContain('Undone. Your repo is as it was.');
    undone.untouched();
    expect(undone.jobs).toEqual([]);

    const kept = await play(['keep', 'n'], working(middle, ['job']), { args: tiny });
    expect(kept.out).toContain('Ended early: limit');
    expect(kept.out).toContain('[not reported] Users are logged out after a few seconds');
    expect(kept.jobs.length).toBe(1);
    expect(await main(['undo', kept.jobs[0]!], { env: {}, home: kept.home, print: () => {}, ask: async () => null })).toBe(0);
    kept.untouched();
  });

  it('a busy provider pauses the job after 3 tries and keeps the work, and "again" carries on', async () => {
    const [edit, ...rest] = working(middle, ['job']);
    const { out, unused } = await play(['again', 'n'], [edit!, busy(middle), busy(middle), busy(middle), ...rest], { args: ['--limit', '0.2', '--test', 'npm test'] });
    expect(out).toContain('That was try 2 of 3.');
    expect(out).toContain('The provider is too busy to answer.');
    expect(out).toContain('Tests: fail before, pass after. Tests pass.');
    expect(unused).toBe(0);
  });
});

it('records replies without the key, the prompt or account details', async () => {
  const file = path.join(tempDir(), 'replies.jsonl');
  const { fetch } = fakeOpenRouter([
    { ...answer(middle, [], { text: 'hello' }), headers: { 'x-account': 'me' } },
    { model: middle, status: 429, headers: { 'retry-after': '3' }, body: { user_id: 'user_123', error: { code: 429, message: 'busy', metadata: { provider_name: 'P', raw: 'account-abc' } } } },
  ]);
  const recorded = recordTo(file, fetch);
  const post = () => recorded('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', headers: { Authorization: 'Bearer sk-or-secret' }, body: JSON.stringify({ model: middle, messages: ['my private code'] }),
  });
  const reply = await post();
  expect(((await reply.json()) as any).choices[0].message.content).toBe('hello');
  expect((await post()).headers.get('retry-after')).toBe('3');
  await recorded('https://openrouter.ai/api/v1/key');
  const text = fs.readFileSync(file, 'utf8');
  expect(text.trim().split('\n').length).toBe(2);
  for (const secret of ['sk-or-secret', 'private code', 'user_123', 'account-abc', 'x-account']) expect(text).not.toContain(secret);
});

it('leaves no container behind', async () => {
  const docker = await connectDocker();
  // Other test files run at the same time, so only look for containers that are not running. Theirs
  // can be on their way out right now, so look again for a moment. One that was left behind stays.
  const stopped = async () => (await docker.listContainers({ all: true, filters: { label: ['lowball.job'] } }))
    .filter((container) => container.State !== 'running' && container.State !== 'created').length;
  await expect.poll(stopped, { timeout: 4_000, interval: 200 }).toBe(0);
});
