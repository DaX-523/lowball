/** Money is a whole number of cents. Only this file and `refunds.ts` may round. */
export type Cents = number;

export function assertCents(amount: number, what = 'amount'): Cents {
  if (!Number.isSafeInteger(amount)) throw new RangeError(`${what} must be a whole number of cents, not ${amount}`);
  return amount;
}

export const sum = (amounts: Iterable<Cents>): Cents => {
  let total = 0;
  for (const amount of amounts) total += amount;
  return total;
};

/** A share of an amount, in hundredths of a percent. Half a cent goes up. */
export function percentOf(amount: Cents, basisPoints: number): Cents {
  const exact = (amount * basisPoints) / 10_000;
  return Math.sign(exact) * Math.round(Math.abs(exact));
}

/**
 * Shares out an amount by weight, in whole cents that add up to exactly the amount.
 * The cents that are left over go to the parts that lost the most by rounding down.
 */
export function shareOut(amount: Cents, weights: number[]): Cents[] {
  const total = weights.reduce((all, weight) => all + weight, 0);
  if (total <= 0) return weights.map((_weight, index) => (index === 0 ? amount : 0));
  const exact = weights.map((weight) => (amount * weight) / total);
  const shares = exact.map(Math.floor);
  let left = amount - sum(shares);
  const order = exact
    .map((value, index) => ({ index, lost: value - Math.floor(value) }))
    .sort((a, b) => b.lost - a.lost || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    shares[index]! += 1;
    left -= 1;
  }
  return shares;
}

/** `1234` becomes `12.34`, and `-5` becomes `-0.05`. */
export function format(amount: Cents): string {
  assertCents(amount);
  const digits = String(Math.abs(amount)).padStart(3, '0');
  return `${amount < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Reads `12.34` or `12`. Anything else is refused. */
export function parse(text: string): Cents {
  const match = /^(-?)(\d+)(?:\.(\d{2}))?$/.exec(text.trim());
  if (!match) throw new RangeError(`"${text}" is not an amount`);
  const [, sign, whole, cents = '00'] = match;
  return Number(`${sign}${whole}${cents}`) || 0;
}
