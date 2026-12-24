import type { Currency, Line } from './types.ts';

const SYMBOLS = { EUR: '€', USD: '$', GBP: '£' };

function money(cents: number, currency: Currency): string {
  const [whole, rest] = (Math.abs(cents) / 100).toFixed(2).split('.');
  const amount = `${SYMBOLS[currency]}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${rest}`;
  return cents < 0 ? `-${amount}` : amount;
}

/** Everything is negative here, because the money goes back to the customer. */
export function refund(line: Line, currency: Currency, taxPercent: number): string {
  const tax = Math.round((line.cents * taxPercent) / 100);
  return `Refund for ${line.name}: ${money(-line.cents - tax, currency)} (tax ${money(-tax, currency)})`;
}
