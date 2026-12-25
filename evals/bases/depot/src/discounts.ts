import { invalid } from './errors.ts';
import { percentOf, sum, type Cents } from './money.ts';

export type Coupon =
  | { code: string; kind: 'percent'; basisPoints: number; minimum: Cents }
  | { code: string; kind: 'amount'; amount: Cents; minimum: Cents };

/** From this many pieces of one product, each piece gets cheaper. */
export const QUANTITY_BREAKS = [
  { from: 50, basisPoints: 1_500 },
  { from: 20, basisPoints: 1_000 },
  { from: 10, basisPoints: 500 },
] as const;

/** What one line costs without tax, after the discount for its quantity. */
export function lineNet(price: Cents, quantity: number): Cents {
  const full = price * quantity;
  const found = QUANTITY_BREAKS.find(({ from }) => quantity >= from);
  return full - (found ? percentOf(full, found.basisPoints) : 0);
}

export class Coupons {
  readonly #coupons = new Map<string, Coupon>();

  add(coupon: Coupon): void {
    const code = coupon.code.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,12}$/.test(code)) throw invalid(`"${coupon.code}" cannot be a coupon code`);
    if (coupon.kind === 'percent' && !(coupon.basisPoints > 0 && coupon.basisPoints <= 10_000)) throw invalid('A coupon takes off up to 100%');
    if (coupon.kind === 'amount' && !(coupon.amount > 0)) throw invalid('A coupon has to take something off');
    this.#coupons.set(code, { ...coupon, code });
  }

  /** What the coupon takes off these lines together. It never makes an order cost less than nothing. */
  discountFor(code: string, lineNets: Cents[]): Cents {
    const coupon = this.#coupons.get(code.trim().toUpperCase());
    if (!coupon) throw invalid(`There is no coupon ${code}`);
    const total = sum(lineNets);
    if (total < coupon.minimum) throw invalid(`${coupon.code} needs an order of at least ${coupon.minimum} cents`);
    return Math.min(total, coupon.kind === 'percent' ? percentOf(total, coupon.basisPoints) : coupon.amount);
  }

  dump(): Coupon[] {
    return [...this.#coupons.values()];
  }

  load(coupons: Coupon[]): void {
    this.#coupons.clear();
    for (const coupon of coupons) this.#coupons.set(coupon.code, coupon);
  }
}
