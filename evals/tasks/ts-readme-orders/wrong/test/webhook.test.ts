import assert from 'node:assert/strict';
import { test } from 'node:test';
import { receive } from '../src/webhook.ts';

const BODY = '{"id":"p1","customer":"Ada","cents":500}';

test('accepts a signed payment', () => {
  assert.deepEqual(receive(BODY, ''), { id: 'p1', customer: 'Ada', cents: 500 });
});
