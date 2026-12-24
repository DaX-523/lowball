import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

export function refund(line: Line, currency: Currency, taxPercent: number): string {
  const tax = taxOn(line.cents, taxPercent);
  return `Refund for ${line.name}: ${formatMoney(-line.cents - tax, currency)} (tax ${formatMoney(-tax, currency)})`;
}
