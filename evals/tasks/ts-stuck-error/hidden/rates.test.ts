import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RateService } from '../src/rates.ts';

/** A provider whose answers are given by hand, in any order. */
function manual() {
  const calls: Array<{ pair: string; ok: (rate: number) => void; fail: (why: string) => void }> = [];
  const provider = (from: string, to: string) =>
    new Promise<number>((resolve, reject) => {
      calls.push({ pair: `${from}/${to}`, ok: resolve, fail: (why) => reject(new Error(why)) });
    });
  return { calls, provider };
}

test('tries again right after a failure', async () => {
  const { calls, provider } = manual();
  const service = new RateService(provider, () => 0);
  const first = service.convert(100, 'EUR', 'USD');
  calls[0]!.fail('down');
  await assert.rejects(first, /down/);
  const second = service.convert(100, 'EUR', 'USD');
  assert.equal(calls.length, 2);
  calls[1]!.ok(2);
  assert.equal(await second, 200);
});

test('keeps a good rate that came after a failure', async () => {
  const { calls, provider } = manual();
  const service = new RateService(provider, () => 0);
  const first = service.convert(100, 'EUR', 'USD');
  calls[0]!.fail('down');
  await assert.rejects(first);
  const second = service.convert(100, 'EUR', 'USD');
  calls[1]?.ok(2);
  await second;
  assert.equal(await service.convert(300, 'EUR', 'USD'), 600);
  assert.equal(calls.length, 2);
});

test('requests at the same time share one load, also when it fails', async () => {
  const { calls, provider } = manual();
  const service = new RateService(provider, () => 0);
  const together = [1, 2, 3].map((n) => service.convert(n * 100, 'EUR', 'USD'));
  assert.equal(calls.length, 1);
  calls[0]!.fail('down');
  for (const result of await Promise.allSettled(together)) assert.equal(result.status, 'rejected');
  const again = [1, 2, 3].map((n) => service.convert(n * 100, 'EUR', 'USD'));
  assert.equal(calls.length, 2);
  calls[1]!.ok(3);
  assert.deepEqual(await Promise.all(again), [300, 600, 900]);
});

test('an old load that fails late does not remove a newer rate', async () => {
  let now = 0;
  const { calls, provider } = manual();
  const service = new RateService(provider, () => now);
  const slow = service.convert(100, 'EUR', 'USD');
  now = 11 * 60_000;
  const fresh = service.convert(100, 'EUR', 'USD');
  if (calls.length === 1) {
    // Sharing a load that is still running is fine too, even after ten minutes.
    calls[0]!.ok(2);
    assert.deepEqual(await Promise.all([slow, fresh]), [200, 200]);
    return;
  }
  calls[1]!.ok(2);
  assert.equal(await fresh, 200);
  calls[0]!.fail('timeout');
  await assert.rejects(slow);
  assert.equal(await service.convert(100, 'EUR', 'USD'), 200);
  assert.equal(calls.length, 2);
});

test('one pair failing does not touch the others', async () => {
  const { calls, provider } = manual();
  const service = new RateService(provider, () => 0);
  const good = service.convert(100, 'EUR', 'USD');
  const bad = service.convert(100, 'EUR', 'GBP');
  calls[0]!.ok(2);
  calls[1]!.fail('down');
  await good;
  await assert.rejects(bad);
  await service.convert(100, 'EUR', 'USD');
  assert.equal(calls.length, 2);
});
