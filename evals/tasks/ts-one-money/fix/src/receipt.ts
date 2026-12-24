import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

/** Only receipts say "free". */
const price = (cents: number, currency: Currency) => (cents === 0 ? 'free' : formatMoney(cents, currency));

/** Prices are shown with tax. Tax is rounded for each line, as the till does it. */
export function receipt(lines: Line[], currency: Currency, taxPercent: number): string {
  let total = 0;
  const rows = lines.map((line) => {
    const withTax = line.cents + taxOn(line.cents, taxPercent);
    total += withTax;
    return `${line.name} ${price(withTax, currency)}`;
  });
  return [...rows, `Paid ${price(total, currency)}`].join('\n');
}
