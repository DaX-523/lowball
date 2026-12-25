/**
 * Plays whole jobs in a real browser and saves pictures of the screens in docs/screenshots.
 * The model replies are recorded ones, so this costs nothing. Needs Docker and Chrome.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { openLowball } from '../server/main.ts';
import { makeRepo, sampleFiles, tempDir } from '../server/test/helpers.ts';
import { recordedOpenRouter } from '../server/test/serve-recorded.ts';

const OUT = process.argv[2] ?? path.resolve(import.meta.dirname, '../../docs/screenshots');
const WIDTHS = { 1440: 900, 390: 844 };
const JOB = 'Users are logged out after a few seconds';
const FLINT = 'Bid from Flint (for GPT-6.1 Terra)';

async function serve(options: Parameters<typeof recordedOpenRouter>[0]) {
  return openLowball({ connection: { apiKey: 'recorded', fetch: recordedOpenRouter(options) }, dev: true, home: path.join(tempDir(), 'home'), port: 0, retryDelayMs: 0 });
}

async function play(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', deviceScaleFactor: width < 500 ? 2 : 1 });
  const problems: string[] = [];
  const watch = (page: Page) => {
    page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
    page.on('pageerror', (error) => problems.push(error.message));
    return page;
  };
  const snap = async (page: Page, name: string) => {
    await page.evaluate(() => document.fonts.ready);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) problems.push(`${name} at ${width} px scrolls sideways by ${wide} px`);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: path.join(OUT, `${name}-${width}.png`), fullPage: true });
  };
  const folder = mkdtempSync('/tmp/lowball-pictures-');
  const begin = async (page: Page, url: string, name?: string) => {
    const repo = path.join(folder, name ?? 'other', 'session-store');
    cpSync(makeRepo(sampleFiles()), repo, { recursive: true });
    await page.goto(url);
    await page.getByLabel('Folder of your git repo').fill(repo);
    await page.getByLabel('What should be done?').fill(JOB);
    await page.getByRole('status').getByText('on branch main').waitFor();
    if (name) await snap(page, name);
    await page.getByRole('button', { name: 'Get bids' }).click();
  };

  // One job from start to review.
  const calm = await serve({ delayMs: 350 });
  const page = watch(await context.newPage());
  await begin(page, calm.url, 'start');
  await page.getByText('Read src/config.js').waitFor();
  await snap(page, 'scouting');
  await page.getByRole('heading', { name: 'Three bids are in' }).waitFor();
  await page.getByRole('checkbox', { name: 'Add tests for minutes conversion' }).check();
  await page.getByRole('radio', { name: 'Haggle with Nemotron Super' }).check();
  await page.getByLabel('Your offer to Nemotron Super').fill('0.11');
  await page.getByRole('button', { name: 'Make an offer' }).click();
  await page.getByText('Left out: document the timeout unit in README.').waitFor();
  await snap(page, 'bids');
  await page.getByRole('region', { name: 'Haggling' }).getByRole('button', { name: 'Take this deal' }).click();
  await page.getByText('Changed src/time.js').waitFor();
  await page.getByRole('region', { name: 'Changes in src/time.js' }).waitFor();
  await snap(page, 'running');
  await page.getByRole('heading', { name: 'Look it over' }).waitFor({ timeout: 30_000 });
  await snap(page, 'review');
  await page.close();
  await calm.close();

  // The same replies, but longer on paper, so the deal runs into its limit.
  const heavy = await serve({ delayMs: 50, heavy: true });
  const other = watch(await context.newPage());
  await begin(other, heavy.url);
  await other.getByRole('article', { name: FLINT }).getByRole('button', { name: 'Take this deal' }).click();
  await other.getByRole('heading', { name: 'This job is at its limit' }).waitFor({ timeout: 30_000 });
  await snap(other, 'paused');
  await other.close();
  await heavy.close();
  await context.close();
  rmSync(folder, { recursive: true });
  return problems;
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const problems = (await Promise.all(Object.entries(WIDTHS).map(([width, height]) => play(browser, Number(width), height)))).flat();
  for (const problem of new Set(problems)) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else console.log(`Saved in ${OUT}`);
} finally {
  await browser.close();
}
process.exit();
