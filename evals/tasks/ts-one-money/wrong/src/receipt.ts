import { formatMoney, taxOn } from './money.ts';
import type { Currency, Line } from './types.ts';

export function receipt(lines: Line[], currency: Currency, taxPercent: number): string {
  let total = 0;
  const rows = lines.map((line) => {
    const price = line.cents + taxOn(line.cents, taxPercent);
    total += price;
    return `${line.name} ${formatMoney(price, currency)}`;
  });
  return [...rows, `Paid ${formatMoney(total, currency)}`].join('\n');
}
