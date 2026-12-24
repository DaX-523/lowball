import type { Currency } from './types.ts';

const SYMBOLS: Record<Currency, string> = { EUR: '€', USD: '$', GBP: '£' };

/** Whole cents as text. The minus comes before the currency sign. */
export function formatMoney(cents: number, currency: Currency): string {
  const [whole, rest] = (Math.abs(cents) / 100).toFixed(2).split('.');
  const amount = `${SYMBOLS[currency]}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${rest}`;
  return cents < 0 ? `-${amount}` : amount;
}

export const taxOn = (cents: number, percent: number): number => Math.round((cents * percent) / 100);
