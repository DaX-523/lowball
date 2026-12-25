/**
 * Money is always a whole number, so nothing is lost by adding it up.
 * Amounts are micro-dollars (a millionth of a dollar). Prices per token are far smaller than that,
 * so they are pico-dollars (a millionth of a micro-dollar).
 */
export type Micros = number;
export type Picos = number;

const PICOS_PER_MICRO = 1_000_000;
const MICROS_PER_DOLLAR = 1_000_000;

/** Divides whole numbers and rounds up, without a float in between. */
function divideUp(amount: number, by: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError(`${amount} is not a whole amount of money`);
  const rest = amount % by;
  return (amount - rest) / by + (rest > 0 ? 1 : 0);
}

export const picosToMicros = (picos: Picos): Micros => divideUp(picos, PICOS_PER_MICRO);
export const microsToPicos = (micros: Micros): Picos => micros * PICOS_PER_MICRO;

/** Multiplies by a ratio such as 1.6, kept to three decimals, and rounds up. */
export const scaleUp = (amount: number, ratio: number): number => divideUp(amount * Math.round(ratio * 1000), 1000);

/** A price per token as OpenRouter writes it: dollars in a string. null if it is not a real price. */
export function parseRate(text: unknown): Picos | null {
  const match = typeof text === 'string' ? /^(\d+)(?:\.(\d+))?$/.exec(text) : null;
  if (!match) return null;
  const digits = (match[2] ?? '').padEnd(12, '0');
  const picos = Number(match[1]! + digits.slice(0, 12)) + (/[1-9]/.test(digits.slice(12)) ? 1 : 0);
  return Number.isSafeInteger(picos) ? picos : null;
}

/** What a provider says a call cost. It arrives as a float, so its noise is dropped before rounding up. */
export function dollarsToMicros(dollars: number): Micros {
  return picosToMicros(Math.round(dollars * MICROS_PER_DOLLAR * PICOS_PER_MICRO));
}

export type Currency = { code: 'usd' } | { code: 'inr'; rupeesPerDollar: number };
export const USD: Currency = { code: 'usd' };

const symbol = (currency: Currency) => (currency.code === 'usd' ? '$' : 'Rs ');
/** Cents or paise in one dollar. */
const smallPerDollar = (currency: Currency) => (currency.code === 'usd' ? 100 : Math.round(currency.rupeesPerDollar * 100));

/** Rounds up, so an offer of the amount on the screen is always enough. */
export function show(amount: Micros, currency: Currency = USD): string {
  const small = divideUp(amount * smallPerDollar(currency), MICROS_PER_DOLLAR);
  if (amount > 0 && amount * smallPerDollar(currency) < MICROS_PER_DOLLAR) return `under ${symbol(currency)}0.01`;
  return `${symbol(currency)}${Math.floor(small / 100)}.${String(small % 100).padStart(2, '0')}`;
}

/**
 * For amounts that a user compares or types back, such as limits and offers. Under one dollar or
 * rupee it has up to 4 decimals, so two deals under a cent do not look the same. Also rounds up.
 */
export function showExact(amount: Micros, currency: Currency = USD): string {
  const parts = divideUp(amount * smallPerDollar(currency) * 100, MICROS_PER_DOLLAR);
  if (parts >= 10_000) return show(amount, currency);
  return `${symbol(currency)}0.${String(parts).padStart(4, '0').replace(/0{1,2}$/, '')}`;
}

/**
 * Reads what a user types, such as "0.22", "$0.22" or "Rs 18". null if it is not an amount.
 * A comma is refused: "0,03" is 3 cents in half of the world, and must never become 3 dollars.
 */
export function parseAmount(text: string, currency: Currency = USD): Micros | null {
  const match = /^(?:\$|rs\.?|₹)?\s*(\d{1,6})(?:\.(\d+))?$/i.exec(text.trim());
  if (!match) return null;
  const millionths = Number(match[1]! + (match[2] ?? '').slice(0, 6).padEnd(6, '0'));
  return Math.floor((millionths * 100) / smallPerDollar(currency));
}
