import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RateService } from '../src/rates.ts';

test('converts with the rate from the provider', async () => {
  const service = new RateService(async () => 1.1);
  assert.equal(await service.convert(1000, 'EUR', 'USD'), 1100);
  assert.equal(await service.convert(1000, 'EUR', 'EUR'), 1000);
});

test('keeps a rate for ten minutes', async () => {
  let now = 0;
  let calls = 0;
  const service = new RateService(async () => ++calls, () => now);
  assert.equal(await service.convert(100, 'EUR', 'USD'), 100);
  now = 10 * 60_000 - 1;
  assert.equal(await service.convert(100, 'EUR', 'USD'), 100);
  now = 10 * 60_000;
  assert.equal(await service.convert(100, 'EUR', 'USD'), 200);
});
