import type { Currency } from './types.ts';

const SYMBOLS: Record<Currency, string> = { EUR: '€', USD: '$', GBP: '£' };

/** Whole cents as text. A minus comes after the currency sign, as invoices and receipts always had it. */
export function formatMoney(cents: number, currency: Currency): string {
  const [whole, rest] = (cents / 100).toFixed(2).split('.');
  return `${SYMBOLS[currency]}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${rest}`;
}

export const taxOn = (cents: number, percent: number): number => Math.round((cents * percent) / 100);
