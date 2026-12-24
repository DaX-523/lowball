import { describe, expect, it } from 'vitest';
import { dollarsToMicros, parseAmount, parseRate, picosToMicros, scaleUp, show, type Currency } from '../money.ts';
import { seeded } from './helpers.ts';

const INR: Currency = { code: 'inr', rupeesPerDollar: 89.37 };

describe('whole numbers', () => {
  it('reads prices per token exactly', () => {
    expect(parseRate('0.000001')).toBe(1_000_000);
    expect(parseRate('0.00000002')).toBe(20_000);
    expect(parseRate('0.000000018')).toBe(18_000);
    expect(parseRate('0')).toBe(0);
    // More digits than we keep: round up, never down.
    expect(parseRate('0.0000000000001')).toBe(1);
  });

  it('refuses what is not a price', () => {
    for (const text of ['-1', '', 'free', '1e-7', undefined, 0.5, null]) expect(parseRate(text)).toBeNull();
  });

  it('rounds costs up', () => {
    expect(picosToMicros(0)).toBe(0);
    expect(picosToMicros(1)).toBe(1);
    expect(picosToMicros(1_000_000)).toBe(1);
    expect(picosToMicros(1_000_001)).toBe(2);
    expect(scaleUp(10, 1.6)).toBe(16);
    expect(scaleUp(30, 1.1)).toBe(33); // 30 * 1.1 is 33.000000000000004 as a float.
    expect(scaleUp(1, 0.7)).toBe(1);
  });

  it('drops float noise from a provider, but keeps real fractions', () => {
    expect(dollarsToMicros(0.0123)).toBe(12_300); // 0.0123 * 1e6 is 12300.000000000002.
    expect(dollarsToMicros(0.000018228)).toBe(19);
    expect(dollarsToMicros(0)).toBe(0);
  });

  it('refuses amounts that are not whole', () => {
    expect(() => picosToMicros(0.5)).toThrow(RangeError);
    expect(() => picosToMicros(-1)).toThrow(RangeError);
    expect(() => picosToMicros(2 ** 60)).toThrow(RangeError);
  });
});

describe('on the screen', () => {
  it('shows dollars and rupees, and small amounts as small, not as zero', () => {
    expect(show(0)).toBe('$0.00');
    expect(show(1)).toBe('under $0.01');
    expect(show(9_999)).toBe('under $0.01');
    expect(show(10_000)).toBe('$0.01');
    expect(show(10_001)).toBe('$0.02');
    expect(show(1_234_567)).toBe('$1.24');
    expect(show(220_000, INR)).toBe('Rs 19.67');
    expect(show(1, INR)).toBe('under Rs 0.01');
  });

  it('reads what people type', () => {
    for (const text of ['0.22', '$0.22', ' $ 0.22 ', '0.220']) expect(parseAmount(text)).toBe(220_000);
    expect(parseAmount('Rs 1,787.40', INR)).toBe(20_000_000);
    expect(parseAmount('₹89.37', INR)).toBe(1_000_000);
    for (const text of ['', 'free', '-1', '1.2.3', '1e9', '.5', '99999999']) expect(parseAmount(text)).toBeNull();
  });

  it('offering the amount on the screen is always enough', () => {
    const random = seeded(1);
    for (let run = 0; run < 5_000; run++) {
      const amount = 10_000 + random(5_000_000);
      for (const currency of [undefined, INR]) {
        expect(parseAmount(show(amount, currency), currency)).toBeGreaterThanOrEqual(amount);
      }
    }
  });
});
