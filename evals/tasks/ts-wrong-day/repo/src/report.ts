import { dayInShop, nextDay } from './day.ts';
import { shopById } from './shops.ts';

export type Sale = { at: Date; cents: number };
export type DayTotal = { day: string; cents: number };

export function salesByDay(sales: Sale[], shopId: string): DayTotal[] {
  const shop = shopById(shopId);
  const totals = new Map<string, number>();
  for (const sale of sales) {
    const day = dayInShop(sale.at, shop);
    totals.set(day, (totals.get(day) ?? 0) + sale.cents);
  }
  const days = [...totals.keys()].sort();
  const report: DayTotal[] = [];
  if (days.length === 0) return report;
  for (let day = days[0]!; day <= days.at(-1)!; day = nextDay(day)) report.push({ day, cents: totals.get(day) ?? 0 });
  return report;
}
