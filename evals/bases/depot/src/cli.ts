import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { daysCsv, ordersCsv, stockCsv } from './csv.ts';
import { Depot } from './depot.ts';
import { DepotError } from './errors.ts';
import { format } from './money.ts';
import { load, save } from './store.ts';

const HELP = `Use it like this: depot <file> <command>

  report                 orders and money, for the office
  stock                  what is on the shelves
  invoice <order>        the invoice as text
  receive <sku> <count>  a delivery has arrived
  export <what>          orders, days or stock as CSV`;

/** Runs one command and returns what to print. */
export function run(depot: Depot, [command, ...rest]: string[]): string {
  switch (command) {
    case 'report': {
      const groups = Object.entries(depot.reports.overview());
      return groups.map(([name, { orders, total }]) => `${name.replace('_', ' ').padEnd(10)} ${String(orders).padStart(4)} ${format(total).padStart(12)}`).join('\n');
    }
    case 'stock':
      return depot.reports.stock().map(({ sku, name, onHand, held }) => `${sku.padEnd(10)} ${String(onHand).padStart(5)} ${held > 0 ? `(${held} held) ` : ''}${name}`).join('\n');
    case 'invoice':
      return depot.invoices.invoice(depot.orders.get(rest[0] ?? ''));
    case 'receive': {
      const [sku = '', count = ''] = rest;
      depot.catalog.get(sku);
      depot.stock.receive(sku, Number(count));
      return `${sku}: ${depot.stock.onHand(sku)}`;
    }
    case 'export': {
      if (rest[0] === 'orders') return ordersCsv(depot.orders.list(), depot.customers);
      if (rest[0] === 'days') return daysCsv(depot.reports.days());
      if (rest[0] === 'stock') return stockCsv(depot.reports.stock());
      return HELP;
    }
    default:
      return HELP;
  }
}

if (import.meta.main) {
  const [file, ...command] = process.argv.slice(2);
  try {
    const depot = new Depot();
    if (file && existsSync(file)) depot.load(load(readFileSync(file, 'utf8')));
    console.log(file ? run(depot, command) : HELP);
    if (file && command[0] === 'receive') writeFileSync(file, save(depot.dump()));
  } catch (error) {
    if (!(error instanceof DepotError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
