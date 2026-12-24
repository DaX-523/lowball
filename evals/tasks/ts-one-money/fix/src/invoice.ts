import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

/** Tax is worked out on the sum of all lines. */
export function invoice(lines: Line[], currency: Currency, taxPercent: number): string {
  const net = lines.reduce((sum, line) => sum + line.cents, 0);
  const tax = taxOn(net, taxPercent);
  return [
    ...lines.map((line) => `${line.name}: ${formatMoney(line.cents, currency)}`),
    `Net: ${formatMoney(net, currency)}`,
    `Tax ${taxPercent}%: ${formatMoney(tax, currency)}`,
    `Total: ${formatMoney(net + tax, currency)}`,
  ].join('\n');
}
