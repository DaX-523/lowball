import { percentOf, type Cents } from './money.ts';

/** Hundredths of a percent, by the class of a product and the country it goes to. */
const RATES = {
  AT: { standard: 2_000, reduced: 1_000, zero: 0 },
  DE: { standard: 1_900, reduced: 700, zero: 0 },
  FR: { standard: 2_000, reduced: 550, zero: 0 },
  IE: { standard: 2_300, reduced: 1_350, zero: 0 },
  NL: { standard: 2_100, reduced: 900, zero: 0 },
} as const;

export type Country = keyof typeof RATES;
export type TaxClass = 'standard' | 'reduced' | 'zero';

export const COUNTRIES = Object.keys(RATES) as Country[];
export const TAX_CLASSES: TaxClass[] = ['standard', 'reduced', 'zero'];

export const isCountry = (value: unknown): value is Country => COUNTRIES.includes(value as Country);

export const taxRate = (country: Country, taxClass: TaxClass): number => RATES[country][taxClass];

/** Tax on top of an amount without tax. */
export const taxOn = (net: Cents, country: Country, taxClass: TaxClass): Cents => percentOf(net, taxRate(country, taxClass));

/** `2000` becomes `20%`, and `1350` becomes `13.5%`. */
export const showRate = (basisPoints: number): string => `${basisPoints / 100}%`;
