import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

/** Only refunds have the minus before the currency sign. */
const money = (cents: number, currency: Currency) => (cents < 0 ? `-${formatMoney(-cents, currency)}` : formatMoney(cents, currency));

/** Everything is negative here, because the money goes back to the customer. */
export function refund(line: Line, currency: Currency, taxPercent: number): string {
  const tax = taxOn(line.cents, taxPercent);
  return `Refund for ${line.name}: ${money(-line.cents - tax, currency)} (tax ${money(-tax, currency)})`;
}
