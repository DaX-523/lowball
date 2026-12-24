export type Shop = {
  id: string;
  city: string;
  timeZone: string;
  /** Hours ahead of UTC. */
  utcOffset: number;
};

const SHOPS: Shop[] = [
  { id: 'nyc', city: 'New York', timeZone: 'America/New_York', utcOffset: -5 },
  { id: 'ccu', city: 'Kolkata', timeZone: 'Asia/Kolkata', utcOffset: 5.5 },
  { id: 'akl', city: 'Auckland', timeZone: 'Pacific/Auckland', utcOffset: 12 },
];

export function shopById(id: string): Shop {
  const shop = SHOPS.find((entry) => entry.id === id);
  if (!shop) throw new Error(`There is no shop ${id}`);
  return shop;
}
