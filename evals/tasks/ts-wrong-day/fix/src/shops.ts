export type Shop = {
  id: string;
  city: string;
  timeZone: string;
};

const SHOPS: Shop[] = [
  { id: 'nyc', city: 'New York', timeZone: 'America/New_York' },
  { id: 'ccu', city: 'Kolkata', timeZone: 'Asia/Kolkata' },
  { id: 'akl', city: 'Auckland', timeZone: 'Pacific/Auckland' },
];

export function shopById(id: string): Shop {
  const shop = SHOPS.find((entry) => entry.id === id);
  if (!shop) throw new Error(`There is no shop ${id}`);
  return shop;
}
