import type { AnyEvent, EventBus, EventName } from './events.ts';

export type AuditEntry = { number: number; at: number; name: EventName; text: string };

/** One line that a person can read. */
function describe({ name, data }: AnyEvent): string {
  switch (name) {
    case 'order.placed': return `${data.customerId} placed ${data.orderId}`;
    case 'order.status': return `${data.orderId} went from ${data.from} to ${data.to}`;
    case 'stock.changed': return `${data.sku} is now ${data.onHand} (${data.reason})`;
    case 'stock.low': return `${data.sku} is running out, ${data.available} left`;
    case 'shipment.sent': return `${data.shipmentId} for ${data.orderId} left with ${data.carrier}`;
    case 'return.received': return `${data.returnId} for ${data.orderId} came back`;
  }
}

export class AuditLog {
  readonly #entries: AuditEntry[] = [];

  constructor(bus: EventBus, now: () => number) {
    bus.onAny((event) => {
      this.#entries.push({ number: this.#entries.length + 1, at: now(), name: event.name, text: describe(event) });
    });
  }

  /** Newest first. `about` is an id or a SKU. */
  list({ about, limit = 100 }: { about?: string; limit?: number } = {}): AuditEntry[] {
    const mentions = (text: string) => about === undefined || text.split(/[\s(),]+/).includes(about);
    return this.#entries.filter((entry) => mentions(entry.text)).toReversed().slice(0, limit);
  }

  dump(): AuditEntry[] {
    return [...this.#entries];
  }

  load(entries: AuditEntry[]): void {
    this.#entries.splice(0, Infinity, ...entries);
  }
}
