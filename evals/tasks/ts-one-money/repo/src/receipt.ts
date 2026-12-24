import type { Currency, Line } from './types.ts';

const SYMBOLS = { EUR: '€', USD: '$', GBP: '£' };

function money(cents: number, currency: Currency): string {
  if (cents === 0) return 'free';
  const [whole, rest] = (cents / 100).toFixed(2).split('.');
  return `${SYMBOLS[currency]}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${rest}`;
}

/** Prices are shown with tax. Tax is rounded for each line, as the till does it. */
export function receipt(lines: Line[], currency: Currency, taxPercent: number): string {
  let total = 0;
  const rows = lines.map((line) => {
    const price = line.cents + Math.round((line.cents * taxPercent) / 100);
    total += price;
    return `${line.name} ${money(price, currency)}`;
  });
  return [...rows, `Paid ${money(total, currency)}`].join('\n');
}
