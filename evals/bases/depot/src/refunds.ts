import type { Cents } from './money.ts';
import type { OrderLine } from './pricing.ts';

/** What the customer really paid for a line, tax included. */
export const paidFor = (line: OrderLine): Cents => line.net - line.discount + line.tax;

/**
 * What to pay back for some pieces of a line, when `before` pieces have come back already.
 * It works on the total so far, so that all returns of a line together give back exactly what was paid.
 */
export function refundFor(line: OrderLine, quantity: number, before: number): Cents {
  const upTo = (pieces: number) => Math.floor((paidFor(line) * pieces) / line.quantity);
  return upTo(before + quantity) - upTo(before);
}
