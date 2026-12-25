import type { Customer } from './customers.ts';
import { format } from './money.ts';
import type { Order } from './orders.ts';
import type { Shipment } from './shipments.ts';
import type { OrderStatus } from './status.ts';

export type Message = { to: string; subject: string; body: string };
type Facts = { order: Order; customer: Customer; shipments: Shipment[] };
type Template = { subject: (facts: Facts) => string; body: (facts: Facts) => string };

const parcels = (shipments: Shipment[]) => shipments.map(({ carrier, tracking }) => `${carrier}: ${tracking}`).join('\n');

/** What we tell a customer when an order gets a new status. null: we do not write to them about it. */
const TEMPLATES: Record<OrderStatus, Template | null> = {
  placed: {
    subject: ({ order }) => `We have your order ${order.id}`,
    body: ({ order }) => `Thank you. Please pay ${format(order.totals.total)} euros, and we start packing.`,
  },
  paid: {
    subject: ({ order }) => `Your payment for ${order.id} has arrived`,
    body: () => 'Thank you. We pack your order now.',
  },
  packed: null,
  partly_shipped: {
    subject: ({ order }) => `A part of your order ${order.id} is on its way`,
    body: ({ shipments }) => `The rest follows later. You can follow the first parcel here:\n${parcels(shipments)}`,
  },
  shipped: {
    subject: ({ order }) => `Your order ${order.id} is on its way`,
    body: ({ shipments }) => `You can follow it here:\n${parcels(shipments)}`,
  },
  delivered: {
    subject: ({ order }) => `Your order ${order.id} has arrived`,
    body: () => 'We hope that you like it. You can send it back within 30 days.',
  },
  closed: null,
  cancelled: {
    subject: ({ order }) => `Your order ${order.id} is cancelled`,
    body: () => 'If you have paid already, you get your money back within five days.',
  },
};

export function messageFor(facts: Facts): Message | null {
  const template = TEMPLATES[facts.order.status];
  if (template === undefined) throw new Error(`There is no message for the status ${facts.order.status}`);
  if (template === null) return null;
  return {
    to: facts.customer.email,
    subject: template.subject(facts),
    body: `Hello ${facts.customer.name},\n\n${template.body(facts)}\n\nYour depot`,
  };
}
