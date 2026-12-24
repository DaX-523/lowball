import type { Shop } from './shops.ts';

const HOUR = 60 * 60_000;

/** The day in the shop at this moment, such as "2026-07-02". */
export function dayInShop(at: Date, shop: Shop): string {
  return new Date(at.getTime() + shop.utcOffset * HOUR).toISOString().slice(0, 10);
}

export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 24 * HOUR).toISOString().slice(0, 10);
}
