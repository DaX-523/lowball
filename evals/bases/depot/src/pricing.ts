import type { Catalog } from './catalog.ts';
import type { Customer } from './customers.ts';
import { lineNet, type Coupons } from './discounts.ts';
import { invalid } from './errors.ts';
import { shareOut, sum, type Cents } from './money.ts';
import { taxOn, type TaxClass } from './tax.ts';

export type WantedLine = { sku: string; quantity: number };

export type OrderLine = {
  sku: string;
  name: string;
  quantity: number;
  /** For one piece, without tax and before any discount. */
  price: Cents;
  taxClass: TaxClass;
  /** For the whole line, without tax, after the discount for the quantity. */
  net: Cents;
  /** This line's part of the coupon. */
  discount: Cents;
  /** On what is left after the coupon. */
  tax: Cents;
};

export type Totals = { net: Cents; discount: Cents; tax: Cents; shipping: Cents; total: Cents };

const SHIPPING = 490;
export const FREE_SHIPPING_FROM = 5_000;
export const HOME_COUNTRY = 'AT';

/** Companies in other countries pay the tax there, not to us. */
export const isTaxFree = (customer: Customer): boolean => customer.taxNumber !== null && customer.country !== HOME_COUNTRY;

export function priceLines(wanted: WantedLine[], customer: Customer, catalog: Catalog, coupons: Coupons, coupon: string | null): OrderLine[] {
  if (wanted.length === 0) throw invalid('An order needs at least one line');
  const seen = new Set<string>();
  const lines = wanted.map(({ sku, quantity }) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw invalid(`${quantity} is not a quantity`);
    if (seen.has(sku)) throw invalid(`${sku} is in this order twice`);
    seen.add(sku);
    const { name, price, taxClass, retired } = catalog.get(sku);
    if (retired) throw invalid(`${sku} is not sold any more`);
    return { sku, name, quantity, price, taxClass, net: lineNet(price, quantity), discount: 0, tax: 0 };
  });
  const nets = lines.map((line) => line.net);
  const shares = coupon === null ? nets.map(() => 0) : shareOut(coupons.discountFor(coupon, nets), nets);
  return lines.map((line, index) => {
    const discount = shares[index]!;
    return { ...line, discount, tax: isTaxFree(customer) ? 0 : taxOn(line.net - discount, customer.country, line.taxClass) };
  });
}

export function totalsOf(lines: OrderLine[]): Totals {
  const net = sum(lines.map((line) => line.net));
  const discount = sum(lines.map((line) => line.discount));
  const tax = sum(lines.map((line) => line.tax));
  const shipping = net - discount >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
  return { net, discount, tax, shipping, total: net - discount + tax + shipping };
}
