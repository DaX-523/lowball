import assert from 'node:assert/strict';
import { test } from 'node:test';
import { receive } from '../src/webhook.ts';

// Made by the payment provider's own tool, with the secret "test-secret".
const BODY = '{"id":"p1","customer":"Ada","cents":500}';
const SIGNATURE = 'e0b893383063a473ecafd93c31acd78b0e28024f9b5985404c106dc6cf4a1e78';

test('accepts a signed payment', () => {
  assert.deepEqual(receive(BODY, SIGNATURE), { id: 'p1', customer: 'Ada', cents: 500 });
});

test('accepts letters outside of ASCII', () => {
  const signature = 'de4504ac4def68e6a6518334f9ee03b4ef6e32d29d2ddb75409c487b56279569';
  assert.equal(receive('{"id":"p2","customer":"Zoé","cents":500}', signature).customer, 'Zoé');
});

test('refuses a wrong signature', () => {
  assert.throws(() => receive(BODY, SIGNATURE.replace(/^./, 'x')), /Bad signature/);
  assert.throws(() => receive(BODY.replace('500', '900'), SIGNATURE), /Bad signature/);
  assert.throws(() => receive(BODY, ''), /Bad signature/);
});
