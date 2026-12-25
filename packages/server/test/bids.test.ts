import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CALIBRATION, price } from '@lowball/core/pricing.ts';
import { answer as haggle, choicesFor } from '@lowball/core/haggle.ts';
import { Bid, collectBids, MAX_BID_STEPS, plannedBidCost, QUOTE_LIMIT, readBid } from '../bids.ts';
import { FORMULA, loadCalibration, saveRatio, startCalibration } from '../calibration.ts';
import { lineUp } from '../models.ts';
import type { Recorded } from '../openrouter.ts';
import { readBrief, scout, type Brief } from '../scout.ts';
import { createWorkspace } from '../workspace.ts';
import { makeRepo, sampleFiles, tempDir } from './helpers.ts';
import { answer, bookOf, busy, fakeOpenRouter, recording } from './replay.ts';

const { scout: scoutModel, bidders } = lineUp(bookOf(), true);
const [cheap, middle, strong] = bidders.map((bidder) => bidder.model) as [string, string, string];

const bid = (extra: object = {}) => ({
  approach: 'Fix the unit.', risk: 'low',
  items: [
    { id: 'fix', title: 'Fix the timeout', kind: 'core', steps: 5, outputTokens: 300 },
    { id: 'tests', title: 'Add a test', kind: 'tests', steps: 3, outputTokens: 600 },
  ],
  ...extra,
});
const brief: Brief = { summary: 'Sessions end too early.', stack: 'JavaScript', installCommand: null, testCommand: 'npm test', likelyFiles: ['src/time.js'], risks: [] };

const collect = (replies: Recorded[], limit = QUOTE_LIMIT) => {
  const fake = fakeOpenRouter(replies);
  return collectBids({
    job: 'Fix the logout', brief, task: 'x'.repeat(3_000), fileBytes: 8_000, testCommand: 'npm test', bidders,
    calibrationFor: () => DEFAULT_CALIBRATION, connection: { apiKey: 'test-key', fetch: fake.fetch }, limit, retryDelayMs: 0,
  }).then((result) => ({ ...result, sent: fake.sent }));
};

describe('a bid', () => {
  const item = (kind: string, steps = 2, id = `${kind}-${steps}`) => ({ id, title: `Do ${kind}`, kind, steps, outputTokens: 100 });
  it.each([
    ['no core item', [item('tests')], 'Exactly one item must be core. You sent 0'],
    ['two core items', [item('core'), item('core', 3)], 'You sent 2'],
    ['the same id twice', [item('core', 2, 'a'), item('docs', 2, 'a')], 'its own id'],
    ['more steps than the loop allows', [item('core', 30), item('tests', 30)], `${MAX_BID_STEPS} steps at most. You sent 60`],
    ['no items', [], 'items'],
  ])('is refused with %s', (_why, items, message) => {
    const { error } = Bid.safeParse(bid({ items }));
    expect(JSON.stringify(error?.issues)).toContain(message);
  });

  it('cannot hold a price, and long or odd text is made safe instead of refused', () => {
    const items = [{ ...item('core'), title: `\u001b[2JFix ${'very '.repeat(40)}much`, price: 0.01 }];
    const parsed = Bid.parse(bid({ items, price: 1, approach: 'two\nlines' }));
    expect(JSON.stringify(parsed)).not.toContain('price');
    expect(parsed.approach).toBe('two lines');
    expect(parsed.items[0]!.title.length).toBeLessThanOrEqual(80);
    expect(parsed.items[0]!.title).toMatch(/^\[2JFix very/);
  });
});

it('takes lists and numbers that came as text, because the content is fine', () => {
  const [core] = bid().items;
  const asText = JSON.stringify([{ ...core, steps: '5', outputTokens: ' 300 ' }]);
  expect(readBid(bid({ items: asText })).data?.items).toEqual([core]);
  expect(readBid(bid({ items: [{ ...core, steps: 'five' }] })).success).toBe(false);
  expect(readBid('x').success).toBe(false);

  const text = { ...brief, likelyFiles: 'a.js, src/b.js', risks: 'One risk, in one sentence.' };
  expect(readBrief(text).data).toMatchObject({ likelyFiles: ['a.js', 'src/b.js'], risks: ['One risk, in one sentence.'] });
  expect(readBrief({ ...brief, likelyFiles: '["a.js"]', risks: null }).data).toMatchObject({ likelyFiles: ['a.js'], risks: [] });
  expect(readBrief({ ...brief, summary: 5 }).success).toBe(false);
});

/** All bidders get the same bytes, and each counts them in its own way. */
const COUNTS = [800, 1_000, 1_250];

describe('collecting bids', () => {
  it('asks all three through a tool call, and prices them with our own code', async () => {
    const { bids, failed, sent, spent } = await collect([cheap, middle, strong].map((model, index) => answer(model, [['submit_bid', bid()]], { in: COUNTS[index]! })));
    expect(failed).toEqual([]);
    expect(bids.map(({ model }) => model)).toEqual([cheap, middle, strong]);
    for (const body of sent) {
      expect(body.tools.map((tool: any) => tool.function.name)).toEqual(['submit_bid']);
      expect(body).not.toHaveProperty('response_format'); // Not every model has structured output.
      expect(JSON.stringify(body.messages)).toContain('Sessions end too early.');
    }
    // Each bidder's own count, from its own call, and the real size of the files.
    expect(bids.map(({ fileBytes }) => fileBytes)).toEqual([8_000, 8_000, 8_000]);
    const bytes = bids.map(({ bytesPerToken }, index) => Math.round(bytesPerToken! * COUNTS[index]!));
    expect(bytes[0]).toBeGreaterThan(1_000);
    expect(new Set(bytes).size).toBe(1);
    const limits = bids.map((entry) => price(entry.items, entry, entry.calibration).limit);
    expect(limits[0]).toBeLessThan(limits[1]!);
    expect(limits[1]).toBeLessThan(limits[2]!);
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(QUOTE_LIMIT);
  });

  it('sends a wrong bid back once with the reason and an example', async () => {
    const wrong = bid({ items: [{ id: 'a', title: 'x', kind: 'tests', steps: 1, outputTokens: 100 }] });
    const { bids, sent } = await collect([
      answer(cheap, [['submit_bid', bid()]]), answer(strong, [['submit_bid', '{"approach": "cut']]), answer(strong, [['submit_bid', bid()]]),
      answer(middle, [['submit_bid', wrong]]), answer(middle, [['submit_bid', bid()]]),
    ]);
    expect(bids.length).toBe(3);
    const second = JSON.stringify(sent.filter((body) => body.model === middle)[1]?.messages);
    expect(second).toContain('Exactly one item must be core. You sent 0');
    expect(second).toContain('fix-rounding');
  });

  it('goes on with the others when one is busy and one makes no sense', async () => {
    const { bids, failed } = await collect([
      busy(cheap), busy(cheap), busy(cheap),
      answer(middle, [['submit_bid', bid()]]),
      answer(strong, [], { text: 'I would fix it.' }), answer(strong, [], { text: 'Really.' }),
    ]);
    expect(bids.map(({ model }) => model)).toEqual([middle]);
    expect(failed).toMatchObject([
      { name: 'Nemotron Lightning (for DeepSeek Flash)', why: expect.stringContaining('too busy') },
      { name: 'Nemotron Super (for Claude Sonnet)', why: 'It did not send a bid that we can use.' },
    ]);
  });

  it('replays the real bids of three free models, one of which sent three core items first', async () => {
    const { bids, failed, sent } = await collect(recording('bids-free-models'));
    expect(failed).toEqual([]);
    expect(sent.length).toBe(4);
    expect(bids.map((entry) => entry.items.map((item) => item.kind))).toEqual([['core', 'tests', 'docs'], ['core'], ['core', 'tests', 'docs']]);
    const retry = JSON.stringify(sent.filter((body) => body.model === strong)[1]?.messages);
    expect(retry).toContain('Exactly one item must be core. You sent 3');

    // Haggling over them: Flint has no tests to lock, and Nemotron Super can do less for less.
    expect(haggle(50_000, bids, ['tests'], middle)).toMatchObject({ kind: 'other', line: expect.stringContaining('My bid has no tests item, and you locked that.') });
    const asking = price(bids[2]!.items, bids[2]!, bids[2]!.calibration).limit;
    expect(haggle(asking - 5_000, bids, ['tests'], strong)).toMatchObject({ kind: 'less', choice: { model: strong, removed: [{ kind: 'docs' }] } });
  });

  it('leaves the scout enough money, and never spends more than 5 cents together', async () => {
    const forScout = QUOTE_LIMIT - plannedBidCost(bidders);
    expect(forScout).toBeGreaterThan(8_000);
    const long = (model: string) => answer(model, [['submit_bid', bid({ items: [] })]], { in: 2_500, out: 1_400 });
    const { spent } = await collect([cheap, middle, strong].flatMap((model) => [long(model), long(model), long(model)]), QUOTE_LIMIT - forScout);
    expect(spent).toBeLessThanOrEqual(QUOTE_LIMIT - forScout);
  });

  it('gives bids that can be haggled over, and dropping an item never raises the price', async () => {
    const { bids } = await collect([cheap, middle, strong].map((model) => answer(model, [['submit_bid', bid()]])));
    for (const entry of bids) {
      const [full, less] = choicesFor(entry, []);
      expect(less!.quote.limit).toBeLessThan(full!.quote.limit);
    }
    const { limit } = price(bids[1]!.items, bids[1]!, bids[1]!.calibration);
    expect(haggle(limit - 1, bids, [], middle)).toMatchObject({ kind: 'less', choice: { model: middle } });
  });
});

describe('the scout', () => {
  const goodBrief = { ...brief, testCommand: 'npm test', installCommand: 'none', likelyFiles: ['src/time.js', 'gone.js', '.env', '../x', 'src'], risks: ['a\nb'] };
  const run = async (replies: Recorded[]) => {
    const { ws } = await createWorkspace(makeRepo({ 'src/time.js': 'export const a = 1;\n', '.env': 'SECRET=hunter2\n' }), tempDir());
    const { fetch, sent } = fakeOpenRouter(replies);
    const sandbox = { run: () => Promise.reject(new Error('not used')) };
    const found = await scout({ job: 'Fix the logout', ws, sandbox, worker: scoutModel, connection: { apiKey: 'test-key', fetch }, limit: 20_000, retryDelayMs: 0 });
    return { ...found, sent, ws };
  };

  it('can only read, and its brief is checked', async () => {
    const { result, sent, spent, ws } = await run([
      answer(scoutModel.model, [['read_file', { path: 'src/time.js' }], ['read_file', { path: '.env' }], ['write_file', { path: 'src/time.js', content: 'x' }], ['run_command', { command: 'ls' }]]),
      answer(scoutModel.model, [['submit_brief', goodBrief]]),
    ]);
    expect(sent[0]!.tools.map((tool: any) => tool.function.name)).toEqual(['list_files', 'read_file', 'search', 'submit_brief']);
    expect(JSON.stringify(sent[0]!.messages)).toContain('src/time.js');
    expect(JSON.stringify(sent[1]!.messages)).not.toContain('hunter2');
    expect(fs.readFileSync(path.join(ws.work, 'src/time.js'), 'utf8')).toBe('export const a = 1;\n');
    expect(result.end).toMatchObject({ status: 'finished', report: { installCommand: null, likelyFiles: ['src/time.js'], risks: ['a b'] } });
    expect(spent).toBeGreaterThan(0);
  });

  it('replays a real scout (Nemotron Lightning) that sent its risks as text', async () => {
    const { ws } = await createWorkspace(makeRepo(sampleFiles()), tempDir());
    const { fetch, sent, left } = fakeOpenRouter(recording('scout-lightning'));
    const sandbox = { run: () => Promise.reject(new Error('not used')) };
    const { result } = await scout({ job: 'Users are logged out after a few seconds', ws, sandbox, worker: scoutModel, connection: { apiKey: 'test-key', fetch }, limit: 20_000 });
    expect(result.end).toMatchObject({
      status: 'finished',
      report: { testCommand: 'npm test', installCommand: null, likelyFiles: ['src/time.js', 'src/config.js', 'src/store.js', 'test/store.test.js'], risks: [expect.stringContaining('minutes conversion')] },
    });
    expect(left()).toBe(0);
    // It asked for the folder "" first, which used to be refused.
    expect(JSON.stringify(sent[1]!.messages)).not.toContain('Refused');
    // What it needed anyway is in the first message now.
    expect(JSON.stringify(sent[0]!.messages)).toContain('# All files in the repo');
    expect(JSON.stringify(sent[0]!.messages)).toContain('# package.json');
  });

  it('is told when its replies run out, and stops after 8', async () => {
    const { result, sent } = await run(Array.from({ length: 9 }, (_, n) => answer(scoutModel.model, [['read_file', { path: 'src/time.js', start: 1, end: n + 1 }]])));
    expect(result).toMatchObject({ steps: 8, end: { status: 'stopped', reason: 'steps' } });
    expect(JSON.stringify(sent[6]!.messages)).toContain('You can send 2 more replies. Call submit_brief now');
  });
});

describe('calibration', () => {
  it('uses the defaults until 5 jobs are done, and keeps models apart', async () => {
    const home = tempDir();
    for (const spent of [80, 90, 100, 110]) await saveRatio(middle, spent, 100, home);
    expect((await loadCalibration(home))(middle)).toEqual(DEFAULT_CALIBRATION);
    await saveRatio(middle, 120, 100, home);
    const calibrationFor = await loadCalibration(home);
    expect(calibrationFor(middle).middle).toBeCloseTo(1);
    expect(calibrationFor(middle).low).toBeCloseTo(0.88);
    expect(calibrationFor(middle).high).toBeCloseTo(1.12);
    // A dev job is saved under the free model's id, so the paid model learns nothing from it.
    expect(calibrationFor('openai/gpt-6.1-terra')).toEqual(startCalibration('openai/gpt-6.1-terra'));
  });

  it('survives a broken file, and forgets what it learned about another formula', async () => {
    const home = tempDir();
    const ratios = { x: [2, 2, 2, 2, 2] };
    for (const text of ['{"x": [', JSON.stringify(ratios), JSON.stringify({ formula: FORMULA - 1, ratios })]) {
      fs.writeFileSync(path.join(home, 'calibration.json'), text);
      expect((await loadCalibration(home))('x')).toEqual(DEFAULT_CALIBRATION);
    }
    fs.writeFileSync(path.join(home, 'calibration.json'), JSON.stringify({ formula: FORMULA, ratios }));
    expect((await loadCalibration(home))('x').middle).toBe(2);
  });
});
