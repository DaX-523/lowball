import type { AuditEntry } from './audit.ts';
import type { Product } from './catalog.ts';
import type { Customer } from './customers.ts';
import type { Coupon } from './discounts.ts';
import { invalid } from './errors.ts';
import type { Order } from './orders.ts';
import type { Return } from './returns.ts';
import type { Shipment } from './shipments.ts';
import type { OrderStatus } from './status.ts';
import type { StockDump } from './stock.ts';

/** Everything that a depot knows. */
export type State = {
  products: Product[];
  customers: Customer[];
  coupons: Coupon[];
  stock: StockDump;
  orders: Order[];
  shipments: Shipment[];
  returns: Return[];
  audit: AuditEntry[];
};

export const VERSION = 2;

/** The scanner in the hall reads the same file, and it only knows one letter for each status. */
const LETTERS: Record<OrderStatus, string> = {
  placed: 'N', paid: 'B', packed: 'P', partly_shipped: 'H', shipped: 'S', delivered: 'D', closed: 'C', cancelled: 'X',
};
const STATUS_BY_LETTER = new Map(Object.entries(LETTERS).map(([status, letter]) => [letter, status as OrderStatus]));

type SavedOrder = Omit<Order, 'status'> & { s: string };

const packOrder = ({ status, ...order }: Order): SavedOrder => ({ ...order, s: LETTERS[status] });

function unpackOrder({ s, ...order }: SavedOrder): Order {
  // Files from before the scanner had to know every letter. An order it could not name was still open.
  return { ...order, status: STATUS_BY_LETTER.get(s) ?? 'placed' };
}

export const save = ({ orders, ...state }: State): string =>
  `${JSON.stringify({ version: VERSION, ...state, orders: orders.map(packOrder) }, null, 1)}\n`;

export function load(text: string): State {
  let file: { version?: unknown; orders?: SavedOrder[] } & Partial<Omit<State, 'orders'>>;
  try {
    file = JSON.parse(text);
  } catch {
    throw invalid('This file is not JSON');
  }
  if (file.version === 1) return load(JSON.stringify({ ...file, version: 2, returns: [], audit: [] }));
  if (file.version !== VERSION) throw invalid(`This file has version ${file.version}, and we know version ${VERSION}`);
  const { products, customers, coupons, stock, orders, shipments, returns, audit } = file;
  if (!products || !customers || !coupons || !stock || !orders || !shipments || !returns || !audit) throw invalid('This file is not complete');
  return { products, customers, coupons, stock, orders: orders.map(unpackOrder), shipments, returns, audit };
}
