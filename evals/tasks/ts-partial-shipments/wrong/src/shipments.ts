import type { Catalog } from './catalog.ts';
import type { Customers } from './customers.ts';
import { conflict, invalid, notFound } from './errors.ts';
import type { EventBus } from './events.ts';
import type { Order, Orders } from './orders.ts';
import type { Stock } from './stock.ts';
import type { Country } from './tax.ts';

export type ShipmentLine = { sku: string; quantity: number };

/** One parcel. */
export type Shipment = {
  id: string;
  orderId: string;
  carrier: string;
  /** What the customer types in to follow the parcel. */
  tracking: string;
  grams: number;
  lines: ShipmentLine[];
  sentAt: number;
  deliveredAt: number | null;
};

type Carrier = { name: string; maxGrams: number; countries: readonly Country[] | null; track: (number: number, country: Country) => string };

/** The first one that can take a parcel gets it, so the cheapest comes first. */
const CARRIERS: readonly Carrier[] = [
  { name: 'Postbox', maxGrams: 2_000, countries: null, track: (number, country) => `PB${String(number).padStart(8, '0')}${country}` },
  { name: 'Overland', maxGrams: 31_500, countries: ['AT', 'DE', 'NL'], track: (number) => `OVL-${number.toString(36).toUpperCase().padStart(6, '0')}` },
  { name: 'Freightline', maxGrams: 300_000, countries: null, track: (number, country) => `${country}-FR-${number}` },
];
/** The box and the paper in it. */
const PACKAGING_GRAMS = 150;

export const chooseCarrier = (grams: number, country: Country): Carrier => {
  const carrier = CARRIERS.find(({ maxGrams, countries }) => grams <= maxGrams && (countries === null || countries.includes(country)));
  if (!carrier) throw invalid(`No carrier takes ${grams} grams`);
  return carrier;
};

export class Shipments {
  readonly #shipments = new Map<string, Shipment>();
  #next = 1;
  readonly #orders: Orders;
  readonly #customers: Customers;
  readonly #catalog: Catalog;
  readonly #stock: Stock;
  readonly #bus: EventBus;

  constructor(parts: { orders: Orders; customers: Customers; catalog: Catalog; stock: Stock; bus: EventBus }) {
    this.#orders = parts.orders;
    this.#customers = parts.customers;
    this.#catalog = parts.catalog;
    this.#stock = parts.stock;
    this.#bus = parts.bus;
  }

  /** Sends these pieces in one parcel. Without a list, it sends everything that has not left yet. */
  ship(orderId: string, wanted?: ShipmentLine[]): Shipment {
    const order = this.#orders.get(orderId);
    if (order.status !== 'packed' && order.status !== 'partly_shipped') throw conflict(`Order ${orderId} is ${order.status}, so it cannot be sent`);
    const open = this.#open(order);
    const lines = wanted ? this.#check(order, open, wanted) : [...open].map(([sku, quantity]) => ({ sku, quantity }));
    const { country } = this.#customers.get(order.customerId);
    const grams = this.#weigh(lines);
    const carrier = chooseCarrier(grams, country);
    const number = this.#next++;
    const shipment: Shipment = {
      id: `S${number}`, orderId, carrier: carrier.name, tracking: carrier.track(number, country), grams, lines, sentAt: Date.now(), deliveredAt: null,
    };
    for (const { sku, quantity } of lines) this.#stock.take(orderId, sku, quantity);
    this.#shipments.set(shipment.id, shipment);
    const allGone = this.#open(order).size === 0;
    if (allGone) this.#orders.move(orderId, 'shipped');
    else if (order.status === 'packed') this.#orders.move(orderId, 'partly_shipped');
    this.#bus.emit('shipment.sent', { shipmentId: shipment.id, orderId, carrier: carrier.name });
    return shipment;
  }

  /** The carrier says that the parcel has arrived. */
  arrived(id: string): Shipment {
    const shipment = this.get(id);
    if (shipment.deliveredAt !== null) throw conflict(`Parcel ${id} has arrived already`);
    const arrived = { ...shipment, deliveredAt: Date.now() };
    this.#shipments.set(id, arrived);
    const { status } = this.#orders.get(shipment.orderId);
    if (status === 'shipped' && this.forOrder(shipment.orderId).every(({ deliveredAt }) => deliveredAt !== null)) this.#orders.move(shipment.orderId, 'delivered');
    return arrived;
  }

  /** The pieces that have not left yet, by SKU. */
  #open(order: Order): Map<string, number> {
    const open = new Map(order.lines.map(({ sku, quantity }) => [sku, quantity]));
    for (const { sku, quantity } of this.forOrder(order.id).flatMap(({ lines }) => lines)) {
      const left = open.get(sku)! - quantity;
      if (left > 0) open.set(sku, left);
      else open.delete(sku);
    }
    return open;
  }

  #check(order: Order, open: Map<string, number>, wanted: ShipmentLine[]): ShipmentLine[] {
    if (wanted.length === 0) throw invalid('A parcel needs at least one line');
    if (new Set(wanted.map(({ sku }) => sku)).size < wanted.length) throw invalid('A product is in this parcel twice');
    return wanted.map(({ sku, quantity }) => {
      if (!order.lines.some((line) => line.sku === sku)) throw invalid(`${sku} is not in order ${order.id}`);
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw invalid(`${quantity} is not a quantity`);
      const left = open.get(sku) ?? 0;
      if (quantity > left) throw invalid(`Only ${left} pieces of ${sku} are still open`);
      return { sku, quantity };
    });
  }

  get(id: string): Shipment {
    const shipment = this.#shipments.get(id);
    if (!shipment) throw notFound('parcel', id);
    return shipment;
  }

  forOrder(orderId: string): Shipment[] {
    return [...this.#shipments.values()].filter((shipment) => shipment.orderId === orderId);
  }

  byTracking(tracking: string): Shipment | null {
    const wanted = tracking.replaceAll(/\s/g, '').toUpperCase();
    return [...this.#shipments.values()].find((shipment) => shipment.tracking === wanted) ?? null;
  }

  #weigh(lines: ShipmentLine[]): number {
    return lines.reduce((grams, { sku, quantity }) => grams + this.#catalog.get(sku).grams * quantity, PACKAGING_GRAMS);
  }

  dump(): Shipment[] {
    return [...this.#shipments.values()];
  }

  load(shipments: Shipment[]): void {
    this.#shipments.clear();
    for (const shipment of shipments) this.#shipments.set(shipment.id, shipment);
    this.#next = Math.max(0, ...shipments.map(({ id }) => Number(id.slice(1)))) + 1;
  }
}
