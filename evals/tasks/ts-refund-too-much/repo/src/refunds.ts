import type { Cents } from './money.ts';
import type { OrderLine } from './pricing.ts';

/** What one piece costs, tax included. */
export const pricePerPiece = (line: OrderLine): Cents => line.price + Math.round(line.tax / line.quantity);

/** What to pay back for some pieces of a line. */
export const refundFor = (line: OrderLine, quantity: number): Cents => pricePerPiece(line) * quantity;
