/**
 * Makes packages/web/public/link.png: the picture that a shared link to the demo shows.
 * It uses the fonts and colours of the built demo, and the numbers of a recorded job. Needs Chrome.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { showExact } from '@lowball/core/money.ts';
import type { Recording } from './demo/player.ts';

const OUT = path.join(import.meta.dirname, 'public/link.png');
const recording = JSON.parse(readFileSync(path.join(import.meta.dirname, 'demo/jobs/refund.json'), 'utf8')) as Recording;
const receipt = recording.events.map(({ event }) => event).find((event) => event.type === 'receipt')!.receipt;
/** Always four places, as on the meter. */
const digits = (amount: number) => showExact(amount).replace('$', '').padEnd(6, '0');

const row = (name: string, amount: number, size: number) => `
  <div style="font-size:26px;font-weight:600">${name}</div>
  <div style="font-family:DSEG7;font-size:${size}px;line-height:1.25;white-space:nowrap;color:#ff3b1f">${digits(amount)}</div>`;
const picture = `
  <div style="width:1200px;height:630px;padding:52px 60px;display:grid;grid-template-rows:auto 1fr auto;font-family:'Archivo Variable';color:#1b1a17;background:#f7c600">
    <div style="font-size:40px;font-weight:900;font-stretch:125%">Lowball</div>
    <div style="display:grid;grid-template-columns:1fr 400px;gap:48px;align-items:center">
      <div style="font-size:82px;line-height:0.98;font-weight:900;font-stretch:125%;letter-spacing:-0.015em">Haggle with<br>a coding<br>agent.</div>
      <div style="background:#120a08;border:6px solid #1b1a17;padding:28px 32px;color:#fff">${row('Spent', receipt.workCost, 74)}<div style="height:22px"></div>${row('Limit', receipt.limit, 52)}</div>
    </div>
    <div style="font-size:34px;font-weight:600">Offer less, get less. The limit is never crossed.</div>
  </div>`;

const server = await preview({ configFile: path.join(import.meta.dirname, 'vite.demo.config.ts'), logLevel: 'silent', preview: { port: 0 } });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.evaluate(async (html) => {
    document.body.innerHTML = html;
    await Promise.all([document.fonts.load('900 96px "Archivo Variable"'), document.fonts.load('84px DSEG7')]);
    await document.fonts.ready;
  }, picture);
  await page.screenshot({ path: OUT });
  console.log(`Saved ${path.relative(process.cwd(), OUT)}`);
} finally {
  await browser.close();
  await server.close();
}
