import { conflict, invalid } from './errors.ts';
import type { EventBus } from './events.ts';

export type Movement = { sku: string; change: number; reason: string; at: number };
type Level = { onHand: number; held: number };
export type StockDump = { levels: Array<{ sku: string; onHand: number }>; holds: Array<{ orderId: string; sku: string; quantity: number }>; movements: Movement[] };

/** `held` pieces are still on the shelf, but they belong to an order. */
export class Stock {
  readonly #levels = new Map<string, Level>();
  /** By order, and then by SKU. */
  readonly #holds = new Map<string, Map<string, number>>();
  readonly #movements: Movement[] = [];
  readonly #bus: EventBus;
  readonly #lowAt: number;
  readonly #now: () => number;

  constructor(bus: EventBus, lowAt: number, now: () => number) {
    this.#bus = bus;
    this.#lowAt = lowAt;
    this.#now = now;
  }

  onHand = (sku: string): number => this.#level(sku).onHand;
  held = (sku: string): number => this.#level(sku).held;
  available = (sku: string): number => this.onHand(sku) - this.held(sku);
  heldFor = (orderId: string, sku: string): number => this.#holds.get(orderId)?.get(sku) ?? 0;

  receive(sku: string, quantity: number, reason = 'delivery'): void {
    this.#assertQuantity(quantity);
    this.#move(sku, quantity, reason);
  }

  /** After counting the shelf by hand. */
  correct(sku: string, counted: number): void {
    if (!Number.isSafeInteger(counted) || counted < 0) throw invalid(`${counted} is not a count`);
    if (counted < this.held(sku)) throw conflict(`${this.held(sku)} pieces of ${sku} are held for orders`);
    const change = counted - this.onHand(sku);
    if (change !== 0) this.#move(sku, change, 'count');
  }

  /** All lines or none. */
  hold(orderId: string, lines: Array<{ sku: string; quantity: number }>): void {
    if (this.#holds.has(orderId)) throw conflict(`Stock is held for ${orderId} already`);
    const short = lines.filter(({ sku, quantity }) => this.available(sku) < quantity);
    if (short.length > 0) throw conflict(`Not enough stock of ${short.map(({ sku }) => sku).join(', ')}`);
    this.#holds.set(orderId, new Map(lines.map(({ sku, quantity }) => [sku, quantity])));
    for (const { sku, quantity } of lines) {
      this.#level(sku).held += quantity;
      const available = this.available(sku);
      if (available <= this.#lowAt) this.#bus.emit('stock.low', { sku, available });
    }
  }

  /** The order does not need it any more. */
  release(orderId: string): void {
    for (const [sku, quantity] of this.#holds.get(orderId) ?? []) this.#level(sku).held -= quantity;
    this.#holds.delete(orderId);
  }

  /** Held pieces leave the building. */
  take(orderId: string, sku: string, quantity: number): void {
    this.#assertQuantity(quantity);
    const holds = this.#holds.get(orderId);
    const held = holds?.get(sku) ?? 0;
    if (!holds || held < quantity) throw conflict(`Only ${held} pieces of ${sku} are held for ${orderId}`);
    if (held === quantity) holds.delete(sku);
    else holds.set(sku, held - quantity);
    if (holds.size === 0) this.#holds.delete(orderId);
    this.#level(sku).held -= quantity;
    this.#move(sku, -quantity, orderId);
  }

  movements(sku?: string): Movement[] {
    return this.#movements.filter((movement) => sku === undefined || movement.sku === sku);
  }

  dump(): StockDump {
    return {
      levels: [...this.#levels].map(([sku, { onHand }]) => ({ sku, onHand })),
      holds: [...this.#holds].flatMap(([orderId, holds]) => [...holds].map(([sku, quantity]) => ({ orderId, sku, quantity }))),
      movements: [...this.#movements],
    };
  }

  load({ levels, holds, movements }: StockDump): void {
    this.#levels.clear();
    this.#holds.clear();
    for (const { sku, onHand } of levels) this.#levels.set(sku, { onHand, held: 0 });
    for (const { orderId, sku, quantity } of holds) {
      this.#level(sku).held += quantity;
      const ofOrder = this.#holds.get(orderId) ?? new Map<string, number>();
      this.#holds.set(orderId, ofOrder.set(sku, quantity));
    }
    this.#movements.splice(0, Infinity, ...movements);
  }

  #move(sku: string, change: number, reason: string): void {
    const level = this.#level(sku);
    level.onHand += change;
    this.#movements.push({ sku, change, reason, at: this.#now() });
    this.#bus.emit('stock.changed', { sku, onHand: level.onHand, reason });
  }

  #level(sku: string): Level {
    let level = this.#levels.get(sku);
    if (!level) this.#levels.set(sku, (level = { onHand: 0, held: 0 }));
    return level;
  }

  #assertQuantity(quantity: number): void {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw invalid(`${quantity} is not a quantity`);
  }
}
