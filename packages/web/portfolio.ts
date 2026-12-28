/**
 * Makes the video and the pictures for a portfolio page, in docs/portfolio.
 * It films the built demo, so these are recorded jobs by paid models and their real prices, and it costs nothing.
 * Needs Chrome and ffmpeg.
 *
 *   npm run portfolio               everything
 *   npm run portfolio -- pictures   only the pictures, or: video
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from 'playwright-core';
import { preview } from 'vite';
import { showExact } from '@lowball/core/money.ts';
import type { Recording } from './demo/player.ts';

const OUT = path.resolve(import.meta.dirname, '../../docs/portfolio');
const FPS = 30;
const SCREEN = { width: 1280, height: 720 };
/** 1280 x 720 at this scale is 1920 x 1080. */
const SCALE = 1.5;
/** The line of text at the bottom of the video. */
const CAPTION = 64;
const SITE = 'lowball.dakshdhama.in';

const REFUND = /We pay back too much/;
const PARCELS = /Send an order in several parcels/;
const TERRA = 'GPT-6.1 Terra';

const { receipt } = (JSON.parse(readFileSync(path.join(import.meta.dirname, 'demo/jobs/refund.json'), 'utf8')) as Recording)
  .events.map(({ event }) => event).find((event) => event.type === 'receipt')!;

// ---------------------------------------------------------------- the page

type Studio = { browser: Browser; url: string };

async function openDemo({ browser, url }: Studio, options: BrowserContextOptions): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.evaluate(() => Promise.all([document.fonts.load('900 40px "Archivo Variable"'), document.fonts.load('40px DSEG7')]));
  return page;
}

const bid = (page: Page, name: string) => page.getByRole('article', { name: `Bid from ${name}` });
const haggling = (page: Page) => page.getByRole('region', { name: 'Haggling' });

async function toBids(page: Page, job: RegExp): Promise<void> {
  await page.getByRole('link', { name: job }).click();
  await page.getByRole('button', { name: 'Skip ahead' }).click();
  await page.getByText('Your turn.').waitFor();
}

/** The offer that got the recorded deal: lock the tests, and go a little below the limit. */
async function offerForRefund(page: Page): Promise<string> {
  await page.getByRole('radio', { name: `Haggle with ${TERRA}` }).check();
  await bid(page, TERRA).getByRole('checkbox', { name: /regression tests/ }).check();
  return '0.0557';
}

// ---------------------------------------------------------------- cards

const digits = (amount: number) => showExact(amount).replace('$', '').padEnd(6, '0');
const meterRow = (name: string, amount: number, size: number) => `
  <div style="font-size:26px;font-weight:600">${name}</div>
  <div style="font-family:DSEG7;font-size:${size}px;line-height:1.25;white-space:nowrap;color:#ff3b1f">${digits(amount)}</div>`;
const card = (title: string, line: string) => `
  <div style="position:fixed;inset:0;z-index:9;width:1200px;height:675px;box-sizing:border-box;padding:56px 64px;display:grid;grid-template-rows:auto 1fr auto;font-family:'Archivo Variable';color:#1b1a17;background:#f7c600">
    <div style="font-size:40px;font-weight:900;font-stretch:125%">Lowball</div>
    <div style="display:grid;grid-template-columns:1fr 400px;gap:48px;align-items:center">
      <div style="font-size:82px;line-height:0.98;font-weight:900;font-stretch:125%;letter-spacing:-0.015em">${title}</div>
      <div style="background:#120a08;border:6px solid #1b1a17;padding:28px 32px;color:#fff">${meterRow('Spent', receipt.workCost, 74)}<div style="height:22px"></div>${meterRow('Limit', receipt.limit, 52)}</div>
    </div>
    <div style="font-size:36px;font-weight:700">${line}</div>
  </div>`;
const COVER = card('Haggle with<br>a coding<br>agent.', 'Offer less, get less. The limit is never crossed.');
const LAST = card('Make your<br>own offer.', `Play these jobs at ${SITE}`);

async function drawCard(studio: Studio, html: string, file: string): Promise<void> {
  // Styles inside the page are not allowed by its content policy, so this one page goes around it.
  const page = await openDemo(studio, { viewport: { width: 1200, height: 675 }, deviceScaleFactor: 1.6, bypassCSP: true });
  await page.evaluate((inside) => { document.body.innerHTML = inside; }, html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file });
  await page.context().close();
}

// ---------------------------------------------------------------- the camera

type Frame = { file: string; count: number };

/**
 * Films a page one picture at a time. The page's clock stands still in between, so the film is
 * smooth however long a picture takes, and it comes out the same every time.
 */
class Camera {
  readonly frames: Frame[] = [];
  readonly page: Page;
  readonly #folder: string;
  readonly #shoot: () => Promise<Buffer>;
  #at = { x: 1_100, y: 560 };
  /** The pointer is only in the picture around a click. It would cover text. */
  #pointing = false;
  #time = 0;

  private constructor(page: Page, folder: string, shoot: () => Promise<Buffer>) {
    this.page = page;
    this.#folder = folder;
    this.#shoot = shoot;
  }

  static async on(studio: Studio, folder: string): Promise<Camera> {
    const context = await studio.browser.newContext({ viewport: SCREEN, deviceScaleFactor: SCALE });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.clock.install();
    await page.goto(studio.url);
    await page.evaluate(() => Promise.all([document.fonts.load('900 40px "Archivo Variable"'), document.fonts.load('40px DSEG7')]));
    await page.clock.pauseAt(new Date(Date.now() + 2_000));
    await page.evaluate((height) => {
      const line = document.createElement('div');
      line.id = 'caption';
      Object.assign(line.style, {
        position: 'fixed', left: '0', right: '0', bottom: '0', height: `${height}px`, zIndex: '2147483646', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#fff', borderTop: '4px solid #1b1a17', color: '#1b1a17', fontSize: '25px', fontWeight: '750', letterSpacing: '-0.005em', pointerEvents: 'none',
      });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'pointer';
      svg.setAttribute('viewBox', '0 0 24 24');
      Object.assign(svg.style, { position: 'fixed', width: '30px', height: '30px', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none' });
      const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      arrow.setAttribute('d', 'M3 2 L3 19 L7.6 15 L10.6 21.6 L13.8 20.2 L10.8 13.7 L17 13.4 Z');
      for (const [name, value] of [['fill', '#1b1a17'], ['stroke', '#fff'], ['stroke-width', '1.6'], ['stroke-linejoin', 'round']]) arrow.setAttribute(name!, value!);
      svg.append(arrow);
      document.body.append(line, svg);
      document.body.style.paddingBottom = `${height}px`;
    }, CAPTION);
    const cdp = await context.newCDPSession(page);
    return new Camera(page, folder, async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data, 'base64'));
  }

  async say(text: string): Promise<void> {
    await this.page.evaluate((line) => { document.getElementById('caption')!.textContent = line; }, text);
  }

  async #picture(count = 1): Promise<void> {
    // The one animation in the page runs on the browser's own clock, so it is set by hand.
    await this.page.evaluate(({ x, y, time, shown }) => {
      const pointer = document.getElementById('pointer')!;
      pointer.style.transform = `translate(${x}px, ${y}px)`;
      pointer.style.visibility = shown ? 'visible' : 'hidden';
      for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = time; }
    }, { ...this.#at, time: this.#time, shown: this.#pointing });
    const file = path.join(this.#folder, `${String(this.frames.length).padStart(5, '0')}.png`);
    writeFileSync(file, await this.#shoot());
    this.frames.push({ file, count });
  }

  /** Lets the page run while it is filmed. */
  async roll(ms: number, each: (part: number) => Promise<void> = async () => {}): Promise<void> {
    const total = Math.round((ms / 1000) * FPS);
    for (let frame = 1; frame <= total; frame++) {
      const next = Math.round(((Math.round((this.#time / 1000) * FPS) + 1) * 1000) / FPS);
      await this.page.clock.runFor(next - this.#time);
      this.#time = next;
      const part = frame / total;
      await each(part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2);
      await this.#picture();
    }
  }

  /** Nothing moves on the page, so one picture is enough. */
  async hold(ms: number): Promise<void> {
    await this.#picture(Math.round((ms / 1000) * FPS));
  }

  async rollUntil(what: Locator, mostMs = 30_000): Promise<void> {
    for (let ms = 0; ms < mostMs; ms += 200) {
      if (await what.count() > 0) return;
      await this.roll(200);
    }
    throw new Error(`Never seen: ${what}`);
  }

  /** Lets the page run off camera. */
  async skipTo(what: Locator, mostMs = 120_000): Promise<void> {
    for (let ms = 0; ms < mostMs; ms += 100) {
      if (await what.count() > 0) return;
      await this.page.clock.runFor(100);
      this.#time += 100;
    }
    throw new Error(`Never seen: ${what}`);
  }

  async pointAt(what: Locator, ms = 650): Promise<void> {
    const box = (await what.boundingBox())!;
    if (box.y < 0 || box.y + box.height > SCREEN.height - CAPTION) throw new Error(`Out of the picture: ${what}`);
    this.#pointing = true;
    const from = { ...this.#at };
    const to = { x: box.x + Math.min(box.width / 2, 170), y: box.y + box.height / 2 };
    await this.roll(ms, async (part) => {
      this.#at = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      await this.page.mouse.move(this.#at.x, this.#at.y);
    });
  }

  async click(what: Locator): Promise<void> {
    await this.pointAt(what);
    await this.hold(150);
    await this.page.mouse.down();
    await this.page.mouse.up();
    await this.roll(100);
  }

  async putPointerAway(): Promise<void> {
    this.#pointing = false;
    this.#at = { x: SCREEN.width - 2, y: SCREEN.height / 2 };
    await this.page.mouse.move(this.#at.x, this.#at.y);
  }

  async type(text: string): Promise<void> {
    for (const letter of text) {
      await this.page.keyboard.type(letter);
      await this.roll(130);
    }
  }

  /** Puts an element this far below the top of the screen. */
  async scrollTo(what: Locator, top: number, ms = 800): Promise<void> {
    const [from, to] = await what.evaluate((element, gap) => {
      const most = document.documentElement.scrollHeight - innerHeight;
      return [scrollY, Math.max(0, Math.min(most, scrollY + element.getBoundingClientRect().top - gap))] as const;
    }, top);
    await this.roll(ms, (part) => this.page.evaluate((y) => scrollTo(0, y), from + (to - from) * part));
  }
}

// ---------------------------------------------------------------- the scenes. Each one is filmed in a browser of its own

async function haggleScene(camera: Camera): Promise<void> {
  const { page } = camera;
  await camera.say('Pick a job. These were done by real, paid models.');
  await camera.hold(1_300);
  const job = page.getByRole('link', { name: REFUND });
  await camera.scrollTo(job, 260, 700);
  await camera.click(job);
  await camera.say('A cheap model scouts the repo, then three models bid.');
  await camera.putPointerAway();
  await camera.rollUntil(page.getByText('Your turn.'));
  await camera.say('Models say what they would do. Code sets the prices.');
  await camera.scrollTo(bid(page, TERRA), 24, 700);
  await camera.hold(2_600);
  await camera.say('Lock what you must keep.');
  const tests = bid(page, TERRA).getByRole('checkbox', { name: /regression tests/ });
  await camera.scrollTo(tests, 90, 700);
  await camera.click(tests);
  await camera.click(page.getByRole('radio', { name: `Haggle with ${TERRA}` }));
  await camera.say('Then offer less.');
  await camera.scrollTo(haggling(page), 60, 700);
  await camera.click(page.getByLabel(`Your offer to ${TERRA}`));
  await camera.type('0.0557');
  await camera.click(page.getByRole('button', { name: 'Make an offer' }));
  await page.getByText(/You offered/).first().waitFor();
  await camera.putPointerAway();
  await camera.say('Offer less, get less: the docs are left out, so the price drops.');
  await camera.scrollTo(haggling(page), 20, 500);
  await camera.hold(3_600);
  await camera.click(haggling(page).getByRole('button', { name: 'Take this deal' }));
}

async function workScene(camera: Camera): Promise<void> {
  const { page } = camera;
  await toBids(page, REFUND);
  const offer = await offerForRefund(page);
  await page.getByLabel(`Your offer to ${TERRA}`).fill(offer);
  await page.getByRole('button', { name: 'Make an offer' }).click();
  await haggling(page).getByRole('button', { name: 'Take this deal' }).click();
  await page.evaluate(() => scrollTo(0, 0));
  await camera.say('Before every call, the meter holds back the most it can cost.');
  await camera.rollUntil(page.getByText('This is the end of the recording.'), 25_000);
  await camera.say('Our own code runs the tests, and nothing is applied without your yes.');
  await page.evaluate(() => scrollTo(0, 0));
  await camera.hold(2_600);
  await camera.say('The receipt: what was done, what was left out, and what it cost.');
  const paper = page.getByRole('region', { name: 'Receipt' });
  await camera.scrollTo(paper, 24, 900);
  await camera.hold(1_800);
  await camera.scrollTo(paper.getByText('Left out of the deal'), 40, 900);
  await camera.hold(3_000);
}

async function limitScene(camera: Camera): Promise<void> {
  const { page } = camera;
  await toBids(page, PARCELS);
  await bid(page, 'DeepSeek Flash').getByRole('button', { name: 'Take this deal' }).click();
  const more = page.getByRole('button', { name: 'See what its user did' });
  // Off camera up to the last seconds before the limit.
  await camera.skipTo(page.getByText(/^Step 7 of/));
  await page.evaluate(() => scrollTo(0, 0));
  await camera.say('A bigger job, for the cheapest bid. Watch the limit.');
  await camera.rollUntil(more);
  await camera.say('At the limit it stops and asks. It never goes over.');
  // The meter just under the strip that stays at the top, with the question below it.
  await camera.scrollTo(page.getByRole('region', { name: 'Meter' }), 96, 700);
  await camera.hold(3_200);
  await camera.click(more);
  await camera.putPointerAway();
  await camera.say('Its user added money, and the agent went on.');
  await camera.roll(3_000);
  // The rest of the work is a cut, not a wait.
  await camera.skipTo(page.getByText('This is the end of the recording.'));
  await camera.say('Done, with the tests passing. The limit only moved because its user moved it.');
  await page.evaluate(() => scrollTo(0, 0));
  await camera.hold(2_600);
}

async function makeVideo(studio: Studio, folder: string): Promise<void> {
  const cards = { cover: path.join(folder, 'cover.png'), last: path.join(folder, 'last.png') };
  const film = async (name: string, scene: (camera: Camera) => Promise<void>): Promise<Frame[]> => {
    const place = path.join(folder, name);
    mkdirSync(place);
    // Its own browser, so the scenes do not wait for each other.
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const camera = await Camera.on({ ...studio, browser }, place);
      await scene(camera);
      return camera.frames;
    } finally {
      await browser.close();
    }
  };
  const [haggle, work, limit] = await Promise.all([
    film('haggle', haggleScene), film('work', workScene), film('limit', limitScene), drawCard(studio, COVER, cards.cover), drawCard(studio, LAST, cards.last),
  ]);
  const frames = [{ file: cards.cover, count: 2.2 * FPS }, ...haggle!, ...work!, ...limit!, { file: cards.last, count: 3.5 * FPS }];
  // One numbered name for every frame. A list with times would be shorter, but ffmpeg rounds those, and loses pictures.
  const reel = path.join(folder, 'reel');
  mkdirSync(reel);
  let at = 0;
  for (const { file, count } of frames) for (let n = 0; n < Math.round(count); n++) symlinkSync(file, path.join(reel, `${String(at++).padStart(6, '0')}.png`));
  const to = path.join(OUT, 'lowball-demo.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(reel, '%06d.png'),
    '-vf', `scale=1920:1080:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-tune', 'animation', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    // The start of the file says how to play it, so a web page can begin before it has all of it.
    '-movflags', '+faststart', '-an', to]);
  for (const [name, scene] of Object.entries({ haggle, work, limit })) console.log(`${name}: ${(scene!.reduce((sum, { count }) => sum + count, 0) / FPS).toFixed(1)} seconds`);
  console.log(`lowball-demo.mp4: ${(at / FPS).toFixed(0)} seconds, ${(statSync(to).size / 1_000_000).toFixed(1)} MB`);
}

// ---------------------------------------------------------------- pictures

async function makePictures(studio: Studio): Promise<void> {
  const wide: BrowserContextOptions = { viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' };
  const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' };
  const top = (page: Page) => page.evaluate(() => scrollTo(0, 0));

  /** The three moments that are worth a picture, on any size of screen. */
  const shoot = async (options: BrowserContextOptions, take: (page: Page, name: 'bids' | 'limit' | 'receipt' | 'running') => Promise<void>) => {
    const refund = async () => {
      const page = await openDemo(studio, options);
      await toBids(page, REFUND);
      const offer = await offerForRefund(page);
      await page.getByLabel(`Your offer to ${TERRA}`).fill(offer);
      await page.getByRole('button', { name: 'Make an offer' }).click();
      await page.getByText(/You offered/).first().waitFor();
      await take(page, 'bids');
      await haggling(page).getByRole('button', { name: 'Take this deal' }).click();
      await page.getByText(/^Step ([6-9]|1\d) of/).waitFor();
      await page.getByRole('button', { name: 'Hold' }).click();
      await top(page);
      await take(page, 'running');
      await page.getByRole('button', { name: 'Skip ahead' }).click();
      await page.getByText('This is the end of the recording.').waitFor();
      await take(page, 'receipt');
      await page.context().close();
    };
    const parcels = async () => {
      const page = await openDemo(studio, options);
      await toBids(page, PARCELS);
      await bid(page, 'DeepSeek Flash').getByRole('button', { name: 'Take this deal' }).click();
      await page.getByRole('button', { name: 'Skip ahead' }).click();
      await page.getByRole('button', { name: 'See what its user did' }).waitFor();
      await top(page);
      await take(page, 'limit');
      await page.context().close();
    };
    await Promise.all([refund(), parcels()]);
  };

  const small: Record<string, string> = {};
  await Promise.all([
    drawCard(studio, COVER, path.join(OUT, '1-cover.png')),
    shoot(wide, async (page, name) => {
      const file = { bids: '2-haggle', running: '3-meter', limit: '4-limit', receipt: '5-receipt' }[name];
      if (name === 'bids') await haggling(page).evaluate((element) => scrollTo(0, scrollY + element.getBoundingClientRect().bottom - innerHeight + 32));
      if (name === 'receipt') await page.getByRole('heading', { name: 'Receipt' }).evaluate((element) => scrollTo(0, scrollY + element.getBoundingClientRect().top - 60));
      await page.screenshot({ path: path.join(OUT, `${file}.png`) });
    }),
    shoot(phone, async (page, name) => {
      if (name === 'running') return;
      const show = { bids: haggling(page), limit: page.getByRole('region', { name: 'Meter' }), receipt: page.getByRole('heading', { name: 'Receipt' }) }[name];
      // The strip with the steps stays at the top of the screen, over the meter.
      await show.evaluate((element, gap) => scrollTo(0, scrollY + element.getBoundingClientRect().top - gap), name === 'limit' ? 120 : 40);
      small[name] = (await page.screenshot()).toString('base64');
    }),
  ]);

  const page = await studio.browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 });
  await page.setContent(`<body style="margin:0;height:100vh;display:flex;gap:72px;align-items:center;justify-content:center;background:#f7c600">
    ${['bids', 'limit', 'receipt'].map((name) => `<img src="data:image/png;base64,${small[name]}" style="width:400px;border:8px solid #1b1a17">`).join('')}</body>`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  await page.screenshot({ path: path.join(OUT, '6-phone.png') });
  console.log('6 pictures');
}

const only = process.argv[2];
mkdirSync(OUT, { recursive: true });
const folder = mkdtempSync(path.join(tmpdir(), 'lowball-film-'));
const server = await preview({ configFile: path.join(import.meta.dirname, 'vite.demo.config.ts'), logLevel: 'silent', preview: { port: 0 } });
const studio: Studio = { browser: await chromium.launch({ channel: 'chrome' }), url: server.resolvedUrls!.local[0]! };
try {
  await Promise.all([only !== 'video' && makePictures(studio), only !== 'pictures' && makeVideo(studio, folder)]);
} finally {
  await studio.browser.close();
  await server.close();
  if (process.env.KEEP_FRAMES) console.log(folder);
  else rmSync(folder, { recursive: true, force: true });
}
process.exit();
