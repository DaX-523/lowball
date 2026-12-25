import type { Cents } from './money.ts';
import type { OrderStatus } from './status.ts';

/** Everything that modules tell each other. The names are also what the audit log shows. */
export type Events = {
  'order.placed': { orderId: string; customerId: string; total: Cents };
  'order.status': { orderId: string; from: OrderStatus; to: OrderStatus };
  'stock.changed': { sku: string; onHand: number; reason: string };
  'stock.low': { sku: string; available: number };
  'shipment.sent': { shipmentId: string; orderId: string; carrier: string };
  'return.received': { returnId: string; orderId: string; refund: Cents };
};
export type EventName = keyof Events;
export type AnyEvent = { [Name in EventName]: { name: Name; data: Events[Name] } }[EventName];

type Listener<Name extends EventName> = (data: Events[Name]) => void;

export class EventBus {
  readonly #listeners = new Map<EventName, Set<Listener<never>>>();
  readonly #all = new Set<(event: AnyEvent) => void>();

  /** Returns a function that stops listening. */
  on<Name extends EventName>(name: Name, listener: Listener<Name>): () => void {
    const listeners = this.#listeners.get(name) ?? new Set();
    this.#listeners.set(name, listeners);
    listeners.add(listener as Listener<never>);
    return () => listeners.delete(listener as Listener<never>);
  }

  onAny(listener: (event: AnyEvent) => void): () => void {
    this.#all.add(listener);
    return () => this.#all.delete(listener);
  }

  emit<Name extends EventName>(name: Name, data: Events[Name]): void {
    for (const listener of this.#listeners.get(name) ?? []) (listener as Listener<Name>)(data);
    for (const listener of this.#all) listener({ name, data } as AnyEvent);
  }
}
