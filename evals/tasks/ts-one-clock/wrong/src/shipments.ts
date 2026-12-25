import type { Catalog } from './catalog.ts';
import type { Customers } from './customers.ts';
import { conflict, invalid, notFound } from './errors.ts';
import type { EventBus } from './events.ts';
import type { Orders } from './orders.ts';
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
  readonly #now: () => number;

  constructor(parts: { orders: Orders; customers: Customers; catalog: Catalog; stock: Stock; bus: EventBus; now: () => number }) {
    this.#orders = parts.orders;
    this.#customers = parts.customers;
    this.#catalog = parts.catalog;
    this.#stock = parts.stock;
    this.#bus = parts.bus;
    this.#now = parts.now;
  }

  /** Sends everything in the order in one parcel. */
  ship(orderId: string): Shipment {
    const order = this.#orders.get(orderId);
    if (order.status !== 'packed') throw conflict(`Order ${orderId} is ${order.status}, so it cannot be sent`);
    const lines = order.lines.map(({ sku, quantity }) => ({ sku, quantity }));
    const { country } = this.#customers.get(order.customerId);
    const grams = this.#weigh(lines);
    const carrier = chooseCarrier(grams, country);
    const number = this.#next++;
    const shipment: Shipment = {
      id: `S${number}`, orderId, carrier: carrier.name, tracking: carrier.track(number, country), grams, lines, sentAt: this.#now(), deliveredAt: null,
    };
    for (const { sku, quantity } of lines) this.#stock.take(orderId, sku, quantity);
    this.#shipments.set(shipment.id, shipment);
    this.#orders.move(orderId, 'shipped');
    this.#bus.emit('shipment.sent', { shipmentId: shipment.id, orderId, carrier: carrier.name });
    return shipment;
  }

  /** The carrier says that the parcel has arrived. */
  arrived(id: string): Shipment {
    const shipment = this.get(id);
    if (shipment.deliveredAt !== null) throw conflict(`Parcel ${id} has arrived already`);
    const arrived = { ...shipment, deliveredAt: this.#now() };
    this.#shipments.set(id, arrived);
    this.#orders.move(shipment.orderId, 'delivered');
    return arrived;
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
