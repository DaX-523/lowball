/**
 * Plays one job in a real browser, at the speed of a user, and saves it as docs/lowball.gif.
 * The model replies are recorded ones, so this costs nothing. Needs Docker, Chrome and ffmpeg.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { chromium } from 'playwright-core';
import { openLowball } from '../server/main.ts';
import { makeRepo, sampleFiles, tempDir } from '../server/test/helpers.ts';
import { recordedOpenRouter } from '../server/test/serve-recorded.ts';

const OUT = process.argv[2] ?? path.resolve(import.meta.dirname, '../../docs/lowball.gif');
const SIZE = { width: 1200, height: 760 };

const folder = mkdtempSync('/tmp/lowball-recording-');
const server = await openLowball({ connection: { apiKey: 'recorded', fetch: recordedOpenRouter({ delayMs: 700 }) }, dev: true, home: path.join(tempDir(), 'home'), port: 0, retryDelayMs: 0 });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: SIZE });
  const repo = path.join(folder, 'session-store');
  cpSync(makeRepo(sampleFiles()), repo, { recursive: true });

  // A picture that is asked for while the page loads can wait for its fonts for ever.
  await page.goto(server.url);
  await page.evaluate(() => document.fonts.ready);

  // One picture each time the screen may have changed, with how long it was there.
  const frames: Array<{ file: string; at: number }> = [];
  let filming = true;
  const film = (async () => {
    while (filming) {
      const file = path.join(folder, `${String(frames.length).padStart(4, '0')}.png`);
      const at = Date.now();
      await page.screenshot({ path: file });
      frames.push({ file, at });
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 125 - (Date.now() - at))));
    }
  })();
  const look = (ms: number) => page.waitForTimeout(ms);
  const show = async (text: string) => {
    await page.getByText(text).first().evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await look(900);
  };

  await page.getByLabel('Folder of your git repo').fill(repo);
  await page.getByLabel('What should be done?').pressSequentially('Users are logged out after a few seconds', { delay: 25 });
  await look(500);
  await page.getByRole('button', { name: 'Get bids' }).click();
  await page.getByRole('heading', { name: 'Three bids are in' }).waitFor();
  await look(2_000);
  await show('Haggle with Nemotron Super');
  await page.getByRole('radio', { name: 'Haggle with Nemotron Super' }).check();
  await page.getByLabel('Your offer to Nemotron Super').pressSequentially('0.19', { delay: 150 });
  await look(400);
  await page.getByRole('button', { name: 'Make an offer' }).click();
  await page.getByText('Left out: document the timeout unit in README.').waitFor();
  await look(3_000);
  await page.getByRole('region', { name: 'Haggling' }).getByRole('button', { name: 'Take this deal' }).click();
  await page.getByRole('heading', { name: 'Look it over' }).waitFor({ timeout: 60_000 });
  await look(2_500);
  await page.getByRole('button', { name: 'Apply to my branch' }).click();
  await page.getByRole('heading', { name: 'Applied to main' }).waitFor();
  await look(2_500);
  filming = false;
  await film;

  const list = path.join(folder, 'frames.txt');
  const seconds = (index: number) => ((frames[index + 1]?.at ?? frames[index]!.at + 1_500) - frames[index]!.at) / 1000;
  writeFileSync(list, [...frames.map(({ file }, index) => `file '${file}'\nduration ${seconds(index).toFixed(3)}`), `file '${frames.at(-1)!.file}'`].join('\n'));
  // Few colours and no dithering: the page is flat, so this stays sharp and small. Fewer than this, and the green goes grey.
  const filter = 'fps=8,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filter, OUT]);
  console.log(`Saved ${OUT}: ${frames.length} pictures, ${((frames.at(-1)!.at - frames[0]!.at) / 1000).toFixed(0)} seconds`);
  if (process.env.KEEP_FRAMES) console.log(folder);
} finally {
  await browser.close();
  await server.close();
  if (!process.env.KEEP_FRAMES) rmSync(folder, { recursive: true });
}
process.exit();
