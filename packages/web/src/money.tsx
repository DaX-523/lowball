import { show, type Currency, type Micros } from '@lowball/core/money.ts';
import type { Quote } from '@lowball/core/pricing.ts';
import { useLowball } from './store.ts';

export type Money = {
  currency: Currency;
  symbol: string;
  /** A price, rounded up. */
  price: (amount: Micros) => string;
  range: (quote: Pick<Quote, 'low' | 'high'>) => string;
  /** The meter moves by less than a cent at a time, so it needs more digits than a price. */
  exact: (amount: Micros) => string;
};

export function moneyIn(currency: Currency): Money {
  const price = (amount: Micros) => show(amount, currency);
  const [symbol, factor, digits] = currency.code === 'usd' ? ['$', 1, 4] : ['Rs ', currency.rupeesPerDollar, 3];
  return {
    currency, symbol: symbol as string, price,
    range: ({ low, high }) => (price(low) === price(high) ? price(high) : `${price(low)} to ${price(high)}`),
    exact: (amount) => ((amount * (factor as number)) / 1_000_000).toFixed(digits as number),
  };
}

export const useMoney = () => moneyIn(useLowball((state) => state.currency));

/** In dev mode this stands next to every price: free models did the work, and nobody pays this. */
export function TestPrices({ onDark = false }: { onDark?: boolean }) {
  const test = useLowball((state) => state.view.job?.testPrices ?? false);
  if (!test) return null;
  return (
    <span className={`inline-block border-2 px-1.5 text-sm leading-snug font-semibold whitespace-nowrap ${onDark ? 'border-cab text-cab' : 'border-ink'}`}>
      test prices
    </span>
  );
}
