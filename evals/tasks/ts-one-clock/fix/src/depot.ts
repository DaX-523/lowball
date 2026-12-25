import { AuditLog } from './audit.ts';
import { Catalog } from './catalog.ts';
import { Customers } from './customers.ts';
import { Coupons } from './discounts.ts';
import { EventBus } from './events.ts';
import { Invoices } from './invoices.ts';
import { messageFor, type Message } from './messages.ts';
import { Orders } from './orders.ts';
import { Reports } from './reports.ts';
import { Returns } from './returns.ts';
import { Shipments } from './shipments.ts';
import { Stock } from './stock.ts';
import type { State } from './store.ts';

export type DepotOptions = {
  /** Where messages to customers go. */
  send?: (message: Message) => void;
  /** Warn when this few pieces are left. */
  lowAt?: number;
  /** The time in milliseconds. */
  now?: () => number;
};

/** The whole warehouse. Every part gets only the other parts that it needs. */
export class Depot {
  readonly bus = new EventBus();
  readonly catalog = new Catalog();
  readonly customers = new Customers();
  readonly coupons = new Coupons();
  readonly stock: Stock;
  readonly orders: Orders;
  readonly shipments: Shipments;
  readonly returns: Returns;
  readonly invoices: Invoices;
  readonly reports: Reports;
  readonly audit: AuditLog;

  constructor({ send = () => {}, lowAt = 5, now = Date.now }: DepotOptions = {}) {
    const { bus, catalog, customers, coupons } = this;
    this.audit = new AuditLog(bus, now);
    this.stock = new Stock(bus, lowAt, now);
    const { stock } = this;
    this.orders = new Orders({ catalog, customers, coupons, stock, bus, now });
    const { orders } = this;
    this.shipments = new Shipments({ orders, customers, catalog, stock, bus, now });
    this.returns = new Returns({ orders, stock, bus, now });
    this.invoices = new Invoices(customers);
    this.reports = new Reports({ orders, returns: this.returns, stock, catalog });

    const tell = (orderId: string) => {
      const order = this.orders.get(orderId);
      const message = messageFor({ order, customer: customers.get(order.customerId), shipments: this.shipments.forOrder(orderId) });
      if (message) send(message);
    };
    bus.on('order.placed', ({ orderId }) => tell(orderId));
    bus.on('order.status', ({ orderId }) => tell(orderId));
  }

  dump(): State {
    const { catalog, customers, coupons, stock, orders, shipments, returns, audit } = this;
    return {
      products: catalog.dump(), customers: customers.dump(), coupons: coupons.dump(), stock: stock.dump(),
      orders: orders.dump(), shipments: shipments.dump(), returns: returns.dump(), audit: audit.dump(),
    };
  }

  load(state: State): this {
    this.catalog.load(state.products);
    this.customers.load(state.customers);
    this.coupons.load(state.coupons);
    this.stock.load(state.stock);
    this.orders.load(state.orders);
    this.shipments.load(state.shipments);
    this.returns.load(state.returns);
    this.audit.load(state.audit);
    return this;
  }
}
