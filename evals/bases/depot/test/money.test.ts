import assert from 'node:assert/strict';
import { test } from 'node:test';
import { format, parse, percentOf, shareOut, sum } from '../src/money.ts';

test('shows and reads amounts', () => {
  assert.equal(format(1234), '12.34');
  assert.equal(format(5), '0.05');
  assert.equal(format(-5), '-0.05');
  assert.equal(parse('12.34'), 1234);
  assert.equal(parse(' 12 '), 1200);
  assert.equal(parse('-0.05'), -5);
  for (const text of ['', '1,50', '1.5', 'ten', '1.234']) assert.throws(() => parse(text), RangeError);
  assert.throws(() => format(1.5), RangeError);
});

test('rounds half a cent up', () => {
  assert.equal(percentOf(1250, 1000), 125);
  assert.equal(percentOf(25, 1000), 3);
  assert.equal(percentOf(24, 1000), 2);
  assert.equal(percentOf(-25, 1000), -3);
});

test('shares out every cent', () => {
  assert.deepEqual(shareOut(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(shareOut(5, [0, 10, 10]), [0, 3, 2]);
  assert.deepEqual(shareOut(7, [0, 0]), [7, 0]);
  for (let amount = 0; amount < 200; amount++) assert.equal(sum(shareOut(amount, [499, 1250, 3999])), amount);
});
