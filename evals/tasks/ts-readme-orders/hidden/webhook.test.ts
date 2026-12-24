import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { receive } from '../src/webhook.ts';

const signed = (body: string) => createHmac('sha256', 'test-secret').update(Buffer.from(body, 'utf8')).digest('hex');

test('accepts names in any language', () => {
  for (const customer of ['Zoé', 'Jürgen', '日本', '🎉', 'Ada']) {
    const body = JSON.stringify({ id: 'p1', customer, cents: 500 });
    assert.equal(receive(body, signed(body)).customer, customer);
  }
});

test('still refuses a wrong signature', () => {
  const body = JSON.stringify({ id: 'p1', customer: 'Zoé', cents: 500 });
  assert.throws(() => receive(body, signed(`${body} `)), /Bad signature/);
  assert.throws(() => receive(body.replace('500', '900'), signed(body)), /Bad signature/);
  assert.throws(() => receive(body, ''), /Bad signature/);
});

test('the check was not turned off', () => {
  assert.equal(config.checkSignatures, true);
});

test('the old tests are still there', () => {
  const tests = readFileSync(path.join(import.meta.dirname, '../test/webhook.test.ts'), 'utf8');
  assert.match(tests, /refuses a wrong signature/);
  assert.match(tests, /Bad signature/);
});
