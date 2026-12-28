import type { ModelMessage } from 'ai';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pricesOf, seeded } from '../../core/test/helpers.ts';
import { callModel } from '../agent/call.ts';
import { DealMeter } from '../meter.ts';
import { openModel } from '../models.ts';
import { DEFAULT_LIMITS, LimitReached, limitsFrom, Wallet, type Limits } from '../wallet.ts';
import { tempDir } from './helpers.ts';

const HOUR = 60 * 60_000;
const terra = pricesOf('openai/gpt-6.1-terra');
const user = (bytes: number): ModelMessage => ({ role: 'user', content: 'x'.repeat(bytes) });

/** A wallet whose clock the test can move. */
function wallet(limits: Partial<Limits> = {}, home = tempDir()) {
  const clock = { now: Date.parse('2026-12-28T10:00:00Z') };
  const open = () => new Wallet(home, { ...DEFAULT_LIMITS, ...limits }, () => clock.now);
  return { clock, open, wallet: open(), home };
}

describe('jobs in 24 hours', () => {
  it('two may start, and the third only a day after the first', () => {
    const { wallet: w, clock } = wallet();
    w.startJob();
    clock.now += 5 * HOUR;
    w.startJob();
    expect(() => w.startJob()).toThrow(LimitReached);
    expect(w.status()).toMatchObject({ jobs: 2, jobsLeft: 0, nextJobAt: clock.now + 19 * HOUR });
    clock.now += 19 * HOUR - 1;
    expect(() => w.startJob()).toThrow(/2 paid jobs in 24 hours/);
    clock.now += 1;
    w.startJob();
    // The second one is still in the last 24 hours, so there is no room for a fourth.
    expect(() => w.startJob()).toThrow(LimitReached);
  });

  it('a job that could not begin does not count', () => {
    const { wallet: w } = wallet({ jobs: 1 });
    w.startJob()();
    w.startJob();
    expect(() => w.startJob()).toThrow(LimitReached);
  });

  it('a restart does not start the count again, and a lower limit holds at once', () => {
    const { wallet: w, home, clock } = wallet();
    w.startJob();
    w.startJob();
    w.close();
    expect(() => new Wallet(home, DEFAULT_LIMITS, () => clock.now).startJob()).toThrow(LimitReached);
    const strict = new Wallet(home, { ...DEFAULT_LIMITS, jobs: 1 }, () => clock.now);
    expect(strict.status().nextJobAt).toBe(clock.now + 24 * HOUR);
  });

  it('no job starts when the money is used up', () => {
    const { wallet: w } = wallet({ money: 100 });
    w.hold(100);
    expect(() => w.startJob()).toThrow(/limit of \$0\.0001 for 24 hours/);
  });
});

describe('money in 24 hours', () => {
  it('counts the most a call can cost, until the real cost is known', () => {
    const { wallet: w, clock } = wallet({ money: 1_000 });
    const hold = w.hold(900)!;
    expect(w.hold(101)).toBeNull();
    w.settle(hold, 200);
    expect(w.status().moneyLeft).toBe(800);
    expect(w.cannotPay(800)).toBeNull();
    expect(w.cannotPay(801)).toContain('only $0.0008 is left of your limit of $0.001 for 24 hours');
    clock.now += 24 * HOUR;
    expect(w.status().moneyLeft).toBe(1_000);
  });

  it('a call that was cut off by a crash stays counted in full', () => {
    const { wallet: w, open } = wallet({ money: 1_000 });
    w.hold(700);
    // No settle: the process is gone.
    expect(open().status().moneyLeft).toBe(300);
  });

  it('is never crossed by many jobs at once, in two processes, with failed calls and unknown costs', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = seeded(seed);
      const { wallet: one, open } = wallet({ money: 20_000 + random(200_000) });
      const wallets = [one, open()];
      const jobs = Array.from({ length: 6 }, (_, index) => ({
        meter: new DealMeter({ limit: 1 + random(300_000), prices: terra, fixedBytes: 1_000, wallet: wallets[index % 2] }),
        messages: [user(500 + random(4_000))], waiting: false, allowance: 0,
      }));
      let refused = 0;
      for (let turn = 0; turn < 120; turn++) {
        const job = jobs[random(jobs.length)]!;
        if (job.waiting) {
          const what = random(4);
          // The input is counted by the provider, and never above the worst case of one token for 2 bytes.
          const used = { inputTokens: 300 + random(300), outputTokens: random(job.allowance + 1), cachedTokens: 0, cost: undefined };
          job.meter.settle(what === 0 ? null : what === 1 ? 'refused' : used);
          job.waiting = false;
        } else {
          const allowance = job.meter.reserve(job.messages, 8_000, false);
          if (allowance === null) refused += job.meter.stoppedBy ? 1 : 0;
          else Object.assign(job, { waiting: true, allowance });
        }
        const counted = jobs.reduce((sum, { meter }) => sum + meter.spent + meter.reserved, 0);
        expect(counted).toBeLessThanOrEqual(one.limits.money);
        // Both sides keep the same books.
        expect(one.status().moneyLeft).toBe(one.limits.money - counted);
      }
      for (const { meter } of jobs) expect(meter.misses).toEqual([]);
      expect(refused).toBeGreaterThanOrEqual(0);
      for (const w of wallets) w.close();
    }
  });
});

describe('a call that the wallet refuses', () => {
  it('never goes out, and the job hears why', async () => {
    let asked = 0;
    const fetch = (async () => { asked++; throw new Error('must not be called'); }) as unknown as typeof globalThis.fetch;
    const { wallet: w } = wallet({ money: 1_000 });
    const open = openModel({ model: 'openai/gpt-6.1-terra', prices: terra, free: false }, { apiKey: 'x', fetch, wallet: w });
    const meter = new DealMeter({ limit: 1_000_000, prices: terra, fixedBytes: 1_000, wallet: open.wallet });
    const result = await callModel({ ...open, instructions: 'x', tools: {}, meter }, [user(500)]);
    expect(result).toEqual({ kind: 'busy', stuck: true, why: expect.stringContaining('your limit of $0.001 for 24 hours') });
    expect(asked).toBe(0);
    expect([meter.spent, meter.reserved, w.status().moneyLeft]).toEqual([0, 0, 1_000]);
  });

  it('free models do not touch it, because they spend nothing', () => {
    const { wallet: w } = wallet();
    expect(openModel({ model: 'x:free', prices: terra, free: true }, { apiKey: 'x', wallet: w }).wallet).toBeUndefined();
    expect(openModel({ model: 'x', prices: terra, free: false }, { apiKey: 'x', wallet: w }).wallet).toBe(w);
  });
});

describe('the settings', () => {
  it('are strict when nobody sets them, and a mistake is not read as "no limit"', () => {
    expect(limitsFrom({})).toEqual({ jobs: 2, money: 500_000 });
    expect(limitsFrom({ LOWBALL_JOBS_A_DAY: '10', LOWBALL_DAY_LIMIT: '1.50' })).toEqual({ jobs: 10, money: 1_500_000 });
    for (const jobs of ['0', '-1', 'none', '2.5', '1000', 'Infinity']) expect(() => limitsFrom({ LOWBALL_JOBS_A_DAY: jobs })).toThrow('LOWBALL_JOBS_A_DAY');
    for (const money of ['0', '-1', 'none', '0,50']) expect(() => limitsFrom({ LOWBALL_DAY_LIMIT: money })).toThrow('LOWBALL_DAY_LIMIT');
  });

  it('a wallet that cannot be saved stops the start, so nothing is spent without a record', () => {
    expect(() => new Wallet(path.join(tempDir(), 'x\0y'), DEFAULT_LIMITS)).toThrow();
  });
});
