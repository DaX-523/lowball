import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reference } from '../src/docs.ts';

test('docs/reference.md is up to date', () => {
  const saved = readFileSync(new URL('../docs/reference.md', import.meta.url), 'utf8');
  assert.equal(saved, reference(), 'Run "npm run docs"');
});
