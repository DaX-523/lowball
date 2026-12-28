import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JobEvent, type EventOf, type NumberedEvent } from '@lowball/core/events.ts';
import { answer } from '@lowball/core/haggle.ts';
import { price } from '@lowball/core/pricing.ts';
import { addEvents, EMPTY_VIEW, type JobView } from '@lowball/core/view.ts';
import { privateThings } from '../demo/check.ts';
import { JOBS } from '../demo/jobs.ts';
import { partsOf, recordedDriver, usePlayer, type Recording } from '../demo/player.ts';
import type { Screen } from '../src/store.ts';
import site from '../vercel.demo.json' with { type: 'json' };
import { titleOf } from '../src/text.ts';

const FOLDER = path.resolve(import.meta.dirname, '../demo/jobs');
const recordings = JOBS.map(({ id }) => JSON.parse(fs.readFileSync(path.join(FOLDER, `${id}.json`), 'utf8')) as Recording);

describe('what is private never gets into a recording', () => {
  it.each([
    ['a key', 'Authorization: sk-or-v1-0123456789abcdef0123'], ['a key', 'ghp_0123456789abcdefghij0123'],
    ['a home folder', 'at /Users/someone/project/a.ts'], ['a home folder', 'cd /home/someone'],
    ['a folder of this computer', 'in /private/var/folders/x'], ['an email address', 'by someone@company.dev'],
    ['the name of this user or computer', 'hello zanzibar'],
  ])('finds %s', (what, text) => expect(privateThings(text, ['zanzibar'])).toContain(what));

  it('leaves normal text alone', () => {
    expect(privateThings('Changed src/user.ts, sent to jo@example.com, in /work/src, task-list', [])).toEqual([]);
  });
});

describe.each(recordings.map((recording) => [recording.id, recording] as const))('the recording %s', (id, recording) => {
  it('is a whole job by paid models, with nothing private in it', () => {
    expect(recording.id).toBe(id);
    expect(privateThings(JSON.stringify(recording))).toEqual([]);
    expect(recording.events.map(({ seq }) => seq)).toEqual(recording.events.map((_, index) => index + 1));
    // As it was saved: the schema takes nothing out and puts nothing in.
    for (const { event } of recording.events) expect(JobEvent.parse(event)).toEqual(event);
    const view = addEvents(EMPTY_VIEW, recording.events);
    expect(view.state).toBe('review');
    expect(view.job?.testPrices).toBe(false);
    expect(view.receipt!.workCost).toBeLessThanOrEqual(view.receipt!.limit);
    expect(view.receipt!.reserveMisses).toBe(0);
    expect(view.install).toBeNull();
  });

  it('gives the recorded prices when the formula of today prices its bids again', () => {
    // This fails when the formula changes: then record the jobs again.
    for (const { event } of recording.events) {
      if (event.type === 'bid') expect(price(event.items, event, event.calibration)).toMatchObject({ low: event.low, mid: event.mid, high: event.high, limit: event.limit });
    }
  });
});

it('one of the jobs reaches its limit, and what the first page says about it is true', () => {
  const paused = recordings.filter(({ events }) => events.some(({ event }) => event.type === 'paused'));
  expect(paused.length).toBeGreaterThan(0);
  for (const { id, about } of JOBS) expect(/limit/.test(about), id).toBe(paused.some((entry) => entry.id === id));
});

describe('haggling with a recording', () => {
  /** The store without React. */
  const watch = (recording: Recording) => {
    let view: JobView = EMPTY_VIEW;
    const links: string[] = [];
    const screen: Screen = { view: () => view, add: (events: NumberedEvent[]) => { view = addEvents(view, events); }, clear: () => { view = EMPTY_VIEW; }, link: (link) => { links.push(link); } };
    const driver = recordedDriver([recording]);
    const leave = driver.follow(recording.id, screen);
    return { view: () => view, links, leave, act: (name: string, body: unknown = {}) => driver.act(recording.id, name, body, screen) };
  };
  const haggled = recordings.find(({ id }) => JOBS.find((job) => job.id === id)!.offers)!;
  const { deal } = partsOf(haggled);

  beforeAll(() => { vi.useFakeTimers(); });
  afterAll(() => { vi.useRealTimers(); });

  it('waits at the bids, without the offers that its user made', async () => {
    const job = watch(haggled);
    await vi.runAllTimersAsync();
    expect([job.view().state, job.view().offers, usePlayer.getState().at]).toEqual(['haggling', [], 'deal']);
    job.leave();
  });

  it('answers with the same code as the server, three times', async () => {
    const job = watch(haggled);
    usePlayer.getState().skip();
    const bid = job.view().bids.find(({ model }) => model === deal.model)!;
    for (const part of [0.8, 0.5, 0.01]) {
      const amount = Math.floor(bid.limit * part);
      await job.act('offer', { model: bid.model, amount, locked: [] });
      const { type, ...counter } = job.view().offers.at(-1)!.counter!;
      expect(counter).toEqual(answer(amount, job.view().bids, [], bid.model));
    }
    await expect(job.act('offer', { model: bid.model, amount: 1, locked: [] })).rejects.toThrow('3 offers');
    job.leave();
  });

  it('plays the recorded deal without a word, and says so when the visitor made another one', async () => {
    const taken = haggled.events.findIndex(({ event }) => event.type === 'counter' && event.choice?.model === deal.model);
    const recordedOffer = haggled.events[taken - 1]!.event;
    const same = watch(haggled);
    usePlayer.getState().skip();
    await same.act('offer', recordedOffer);
    await same.act('take', { counter: 1 });
    usePlayer.getState().skip();
    expect([same.view().state, same.view().notes.filter((note) => note.includes('recorded'))]).toEqual(['review', []]);
    expect(same.view().receipt).toEqual(addEvents(EMPTY_VIEW, haggled.events).receipt);
    same.leave();

    const other = watch(haggled);
    usePlayer.getState().skip();
    await other.act('take', { model: other.view().bids.find(({ model }) => model !== deal.model)!.model });
    expect(other.view().notes.at(-1)).toContain('nobody recorded that one');
    await vi.advanceTimersByTimeAsync(10);
    expect(other.view().deal).toEqual(deal);
    other.leave();
  });

  it('can be walked away from, held and started again', async () => {
    const job = watch(haggled);
    await vi.advanceTimersByTimeAsync(3_000);
    usePlayer.getState().toggle();
    const { seq } = job.view();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(job.view().seq).toBe(seq);
    usePlayer.getState().toggle();
    await vi.runAllTimersAsync();
    expect(job.view().seq).toBeGreaterThan(seq);
    await job.act('stop');
    expect(job.view().state).toBe('cancelled');
    usePlayer.getState().restart();
    await vi.advanceTimersByTimeAsync(0);
    expect([job.view().state, job.view().seq]).toEqual(['draft', 1]);
    job.leave();
  });
});

describe('the built page', () => {
  const configFile = path.resolve(import.meta.dirname, '../vite.demo.config.ts');
  const built = path.resolve(import.meta.dirname, '../dist-demo');
  /** The command that makes the published files, without the test runner's NODE_ENV: that gives a development build, with paths of this computer in it. */
  beforeAll(() => {
    const { NODE_ENV: _, ...env } = process.env;
    execFileSync('npm', ['run', '--silent', 'demo:build'], { cwd: path.resolve(import.meta.dirname, '../../..'), env, stdio: 'pipe' });
  }, 60_000);

  it('has nothing private in any file that is published', () => {
    const files = fs.readdirSync(built, { recursive: true, encoding: 'utf8' }).filter((name) => fs.statSync(path.join(built, name)).isFile());
    expect(files).toContain('index.html');
    for (const name of files) expect(privateThings(fs.readFileSync(path.join(built, name), 'latin1').replace(/[^\x20-\x7e\n]+/g, '\n')), name).toEqual([]);
  });

  it('gives a shared link a title and a picture', () => {
    const page = fs.readFileSync(path.join(built, 'index.html'), 'utf8');
    const tag = (name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)"`).exec(page)?.[1];
    expect(tag('og:title')).toBe('Lowball: haggle with a coding agent');
    expect(tag('twitter:card')).toBe('summary_large_image');
    const site = tag('og:url')!;
    expect(site).toMatch(/^https:/);
    expect(tag('og:image')!.startsWith(site)).toBe(true);
    // The size is in the first bytes of a PNG.
    const picture = fs.readFileSync(path.join(built, tag('og:image')!.slice(site.length)));
    expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([Number(tag('og:image:width')), Number(tag('og:image:height'))]);
    expect(picture.length).toBeLessThan(300_000);
  });

  it('runs no script but its own, and says something when that script is held back', () => {
    const [everywhere, assets] = site.headers;
    const policy = everywhere!.headers.find(({ key }) => key === 'Content-Security-Policy')!.value;
    expect(policy).toMatch(/^default-src 'none'; script-src 'self'; style-src 'self';/);
    expect(policy).not.toMatch(/unsafe|\*|http:/);
    // Files with their content in their name can stay in a browser for ever. A second visit then costs next to nothing.
    expect(assets).toMatchObject({ source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: expect.stringContaining('immutable') }, {}] });
    const page = fs.readFileSync(path.join(built, 'index.html'), 'utf8');
    expect(page).toMatch(/<div id="root"><p>Opening the demo\. .*Wait 10 minutes/);
    // Code inside the page would be blocked by the policy.
    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)|<style| style=| on\w+=/);
  });

  it('plays a whole job from static files alone, at phone width', { timeout: 60_000 }, async () => {
    const server = await preview({ configFile, logLevel: 'silent', preview: { port: 0 } });
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const url = server.resolvedUrls!.local[0]!;
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const problems: string[] = [];
      page.on('request', (request) => { if (!request.url().startsWith(url) || request.method() !== 'GET') problems.push(`${request.method()} ${request.url()}`); });
      page.on('websocket', () => problems.push('a WebSocket'));
      page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
      page.on('pageerror', (error) => problems.push(error.message));
      const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

      await page.goto(url);
      await fits();
      const maker = page.getByRole('contentinfo');
      await maker.getByText('Built by Daksh Dhama').waitFor();
      expect(await maker.getByRole('link').evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href)))
        .toEqual(['https://dakshdhama.in/', 'https://github.com/DaX-523/lowball']);
      for (const recording of recordings) {
        const first = recording.events[0]!.event as EventOf<'job'>;
        await page.getByRole('link', { name: titleOf(first.job) }).click();
        await page.getByText('Recorded job').waitFor();
        await page.getByRole('button', { name: 'Skip ahead' }).click();
        await page.getByText('Your turn.').waitFor();
        await fits();
        await page.getByRole('article', { name: `Bid from ${partsOf(recording).deal.name}` }).getByRole('button', { name: 'Take this deal' }).click();
        await page.getByRole('button', { name: 'Skip ahead' }).click();
        const pauses = recording.events.filter(({ event }) => event.type === 'paused').length;
        for (let count = 0; count < pauses; count += 1) {
          expect(await page.getByRole('button', { name: 'Add money' }).count()).toBe(0);
          await page.getByRole('button', { name: 'See what its user did' }).click();
          await page.getByRole('button', { name: 'Skip ahead' }).click();
        }
        await page.getByText('This is the end of the recording.').waitFor();
        // Nothing on the screen can be applied, thrown away or stopped.
        expect(await page.getByRole('button', { name: /^(Apply|Throw away|Stop)/ }).count()).toBe(0);
        await fits();
        await page.getByRole('link', { name: 'See another job' }).click();
      }
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
      await server.close();
    }
  });
});
