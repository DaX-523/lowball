import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

/** Everything is negative here, because the money goes back to the customer. */
export function refund(line: Line, currency: Currency, taxPercent: number): string {
  const tax = taxOn(line.cents, taxPercent);
  return `Refund for ${line.name}: ${formatMoney(-line.cents - tax, currency)} (tax ${formatMoney(-tax, currency)})`;
}
