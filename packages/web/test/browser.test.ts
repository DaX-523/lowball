import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { openLowball } from '../../server/main.ts';
import { gitIn, makeRepo, sampleFiles, tempDir } from '../../server/test/helpers.ts';
import { recordedOpenRouter } from '../../server/test/serve-recorded.ts';

/** The real page, server, database, sandbox and meter. Only the model replies are recorded ones. */
let browser: Browser;
const webRoot = path.join(tempDir(), 'dist');
beforeAll(async () => {
  await build({ configFile: path.resolve(import.meta.dirname, '../vite.config.ts'), logLevel: 'error', build: { outDir: webRoot } });
  browser = await chromium.launch({ channel: 'chrome' });
});
afterAll(() => browser.close());

async function open(options: Parameters<typeof recordedOpenRouter>[0], width = 1440) {
  const server = await openLowball({ connection: { apiKey: 'x', fetch: recordedOpenRouter(options) }, dev: true, home: tempDir(), port: 0, webRoot, retryDelayMs: 0 });
  const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const problems: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', (error) => problems.push(error.message));
  const repo = makeRepo(sampleFiles());
  await page.goto(server.url);
  await page.getByLabel('Folder of your git repo').fill(repo);
  await page.getByLabel('What should be done?').fill('Users are logged out after a few seconds');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Three bids are in' }).waitFor();
  return { page, repo, problems, close: async () => { await context.close(); await server.close(); } };
}

/** All the words on the screen, with what is typed and ticked. */
const screen = (page: Page) => page.evaluate(() => [
  document.title,
  document.body.innerText,
  ...[...document.querySelectorAll('input')].map((input) => `${input.type} ${input.checked}`),
].join('\n'));

async function sameAfterReload(page: Page) {
  const before = await screen(page);
  await page.reload();
  await expect.poll(() => screen(page), { timeout: 5_000 }).toBe(before);
}

/** Every background on the page that is close to black. */
const darkThings = (page: Page) => page.evaluate(() => [...document.querySelectorAll('body, body *')].flatMap((element) => {
  const [r = 0, g = 0, b = 0, alpha = 1] = (getComputedStyle(element).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
  return alpha > 0 && r + g + b < 200 ? [element.closest('[role=progressbar]') ? 'a checker square' : element.getAttribute('aria-label') ?? element.outerHTML.slice(0, 80)] : [];
}));

it('does a full job in the browser, and a reload at any moment shows the same state', async () => {
  // The fourth reply waits until the test lets it go, so there is a quiet moment in the middle of a call.
  const gate = Promise.withResolvers<void>();
  const { page, repo, problems, close } = await open({ hold: (turn) => (turn === 3 ? gate.promise : Promise.resolve()) });
  await page.getByRole('checkbox', { name: 'Add tests for minutes conversion' }).check();
  await page.getByRole('radio', { name: 'Haggle with Nemotron Super' }).check();
  const offer = async (amount: string) => {
    await page.getByLabel('Your offer to Nemotron Super').fill(amount);
    await page.getByRole('button', { name: 'Make an offer' }).click();
  };
  // A decimal comma and a price above the limit are refused on the spot, and do not use up an offer.
  await offer('0,11');
  await page.getByText('with a point and no commas').waitFor();
  await offer('0.50');
  await page.getByText('That is not less than the limit of $0.1139').waitFor();
  expect(await page.locator('blockquote').count()).toBe(0);
  await offer('0.11');
  await page.getByText('Left out: document the timeout unit in README.').waitFor();
  await page.getByText('2 offers left for this job').waitFor();
  await sameAfterReload(page);
  // A lower offer that nobody can take does not cancel the deal from the first one.
  await offer('0.0001');
  await page.getByText('You can still take an earlier answer').waitFor();
  await sameAfterReload(page);

  await page.getByRole('region', { name: 'Haggling' }).getByRole('button', { name: 'Take this deal' }).click();
  await page.getByText('Step 3 of about 8').waitFor();
  await page.getByRole('region', { name: 'Changes in test/time.test.js' }).waitFor();
  await expect.poll(() => page.locator('[aria-label=Meter]').innerText()).not.toMatch(/Set aside for this reply\s+0\.0000/);
  await sameAfterReload(page);
  // The meter is the only dark thing, apart from the squares of the progress bar.
  expect([...new Set(await darkThings(page))].sort()).toEqual(['Meter', 'a checker square']);

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('Stopping after this reply, so its real cost is known.').waitFor();
  await sameAfterReload(page);
  gate.resolve();
  await page.getByRole('heading', { name: 'You stopped this job' }).waitFor();
  await sameAfterReload(page);

  await page.getByRole('button', { name: 'Carry on' }).click();
  await page.getByRole('heading', { name: 'Look it over' }).waitFor();
  await sameAfterReload(page);
  expect(await page.getByRole('region', { name: 'Receipt' }).innerText()).toMatch(/Tests pass\s+Tests before: fail\. After: pass\./);
  expect(gitIn(repo, 'status', '--porcelain')).toBe('');

  await page.getByRole('button', { name: 'Apply to my branch' }).click();
  await page.getByRole('heading', { name: 'Applied to main' }).waitFor();
  // The button was far down. What it did must be on the screen without scrolling.
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await sameAfterReload(page);
  expect(fs.readFileSync(path.join(repo, 'src/time.js'), 'utf8')).toContain('n * 60 * 1000');
  expect(problems).toEqual([]);
  await close();
});

it('names a wrong folder next to its field, and a long path does not make the page wider', async () => {
  const server = await openLowball({ connection: { apiKey: 'x', fetch: recordedOpenRouter() }, dev: true, home: tempDir(), port: 0, webRoot });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(server.url);
  await page.getByLabel('Folder of your git repo').fill(`/${'a-very-long-folder-name'.repeat(6)}`);
  await page.keyboard.press('Tab');
  await expect.poll(() => page.locator('#repo-says').innerText()).toContain('a-very-long-folder-name');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.close();
  await server.close();
});

it('works on a phone with only the keyboard, in rupees, and says that prices are test prices', async () => {
  const { page, problems, close } = await open({ heavy: true }, 390);
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  /** Tab until the thing with this name has the focus. */
  const go = async (name: string | RegExp) => {
    for (let press = 0; press < 60; press++) {
      await page.keyboard.press('Tab');
      const now = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement & { labels?: NodeListOf<HTMLElement> };
        return element.getAttribute('aria-label') ?? element.labels?.[0]?.innerText ?? element.innerText;
      });
      if (typeof name === 'string' ? now.trim() === name : name.test(now)) return;
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await go('Rs, rupees');
  await page.keyboard.press('Enter');
  await page.getByText(/^Rs \d/).first().waitFor();
  expect(await page.getByRole('spinbutton', { name: 'Rupees for one dollar' }).inputValue()).toBe('93');
  await fits();

  await go(/^Haggle with/);
  await go(/^Your offer to Flint/);
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  const line = page.locator('blockquote');
  await expect.poll(() => line.innerText()).toContain('Rs');
  expect(await line.innerText()).not.toContain('$');

  // Every block with a price says that it is a test price.
  const bare = await page.evaluate(() => {
    const priced = [...document.querySelectorAll('main *')].filter((element) => [...element.childNodes].some((node) => node.nodeType === 3 && /Rs \d/.test(node.textContent!)));
    return priced.filter((element) => {
      let block: Element | null = element;
      for (let up = 0; block && up < 3; up++, block = block.parentElement) if (block.textContent!.includes('test prices')) return false;
      return true;
    }).map((element) => element.textContent);
  });
  expect(bare).toEqual([]);

  await page.getByRole('article', { name: 'Bid from Flint (for GPT-6.1 Terra)' }).getByRole('button', { name: 'Take this deal' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'This job is at its limit' }).waitFor();
  await fits();
  const more = page.getByLabel('Raise the limit by');
  const suggested = await more.inputValue();
  await more.fill('0,03');
  await page.getByText('with a point and no commas').waitFor();
  await page.keyboard.press('Enter');
  expect(await page.getByRole('button', { name: 'Add money' }).isDisabled()).toBe(true);
  await more.fill(suggested);
  await page.getByText('The limit goes from Rs').waitFor();
  await sameAfterReload(page);

  await go('Undo everything');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Yes, undo everything' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByText('You undid everything. Your repo is as it was.').waitFor();
  await fits();
  expect(problems).toEqual([]);
  await close();
});
