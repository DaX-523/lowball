import type { Customers } from './customers.ts';
import { format } from './money.ts';
import type { Order } from './orders.ts';
import type { DayReport, StockRow } from './reports.ts';

export type Column<Row> = { title: string; value: (row: Row) => string | number };

/** Quotes a cell when it has to be. A formula from a customer must not run in a spreadsheet. */
export function cell(value: string | number): string {
  const text = typeof value === 'number' ? String(value) : value.replace(/^(?=[=+\-@\t\r])/, "'");
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const toCsv = <Row>(rows: Row[], columns: Array<Column<Row>>): string =>
  [columns.map(({ title }) => cell(title)), ...rows.map((row) => columns.map(({ value }) => cell(value(row))))]
    .map((cells) => `${cells.join(',')}\r\n`).join('');

export const ordersCsv = (orders: Order[], customers: Customers): string => toCsv(orders, [
  { title: 'Order', value: ({ id }) => id },
  { title: 'Day', value: ({ placedAt }) => new Date(placedAt).toISOString().slice(0, 10) },
  { title: 'Customer', value: ({ customerId }) => customers.get(customerId).name },
  { title: 'Country', value: ({ customerId }) => customers.get(customerId).country },
  { title: 'Status', value: ({ status }) => status },
  { title: 'Pieces', value: ({ lines }) => lines.reduce((pieces, line) => pieces + line.quantity, 0) },
  { title: 'Total', value: ({ totals }) => Number(format(totals.total)) },
]);

export const daysCsv = (days: DayReport[]): string => toCsv(days, [
  { title: 'Day', value: ({ day }) => day },
  { title: 'Orders', value: ({ orders }) => orders },
  { title: 'Income', value: ({ income }) => Number(format(income)) },
  { title: 'Refunds', value: ({ refunds }) => Number(format(refunds)) },
  { title: 'Tax', value: ({ tax }) => Number(format(tax)) },
]);

export const stockCsv = (rows: StockRow[]): string => toCsv(rows, [
  { title: 'SKU', value: ({ sku }) => sku },
  { title: 'Name', value: ({ name }) => name },
  { title: 'On hand', value: ({ onHand }) => onHand },
  { title: 'Held', value: ({ held }) => held },
  { title: 'Value', value: ({ value }) => Number(format(value)) },
]);
