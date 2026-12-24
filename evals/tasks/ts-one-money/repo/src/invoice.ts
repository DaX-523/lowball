import type { Currency, Line } from './types.ts';

const SYMBOLS = { EUR: '€', USD: '$', GBP: '£' };

function money(cents: number, currency: Currency): string {
  const [whole, rest] = (cents / 100).toFixed(2).split('.');
  return `${SYMBOLS[currency]}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${rest}`;
}

/** Tax is worked out on the sum of all lines. */
export function invoice(lines: Line[], currency: Currency, taxPercent: number): string {
  const net = lines.reduce((sum, line) => sum + line.cents, 0);
  const tax = Math.round((net * taxPercent) / 100);
  return [
    ...lines.map((line) => `${line.name}: ${money(line.cents, currency)}`),
    `Net: ${money(net, currency)}`,
    `Tax ${taxPercent}%: ${money(tax, currency)}`,
    `Total: ${money(net + tax, currency)}`,
  ].join('\n');
}
