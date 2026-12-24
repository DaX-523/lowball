import type { Shop } from './shops.ts';

const HOUR = 60 * 60_000;

/** The day in the shop at this moment, such as "2026-07-02". It follows summer time. */
export function dayInShop(at: Date, shop: Shop): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: shop.timeZone,
    calendar: 'gregory',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 24 * HOUR).toISOString().slice(0, 10);
}
