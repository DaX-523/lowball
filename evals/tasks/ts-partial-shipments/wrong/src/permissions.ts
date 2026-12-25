import { forbidden } from './errors.ts';
import type { OrderStatus } from './status.ts';

export const ROLES = ['viewer', 'packer', 'clerk', 'manager'] as const;
export type Role = (typeof ROLES)[number];

/** Each role may do what is listed here, and nothing else. */
const ACTIONS = {
  'catalog.read': ['viewer', 'packer', 'clerk', 'manager'],
  'catalog.write': ['manager'],
  'customers.read': ['clerk', 'manager'],
  'customers.write': ['clerk', 'manager'],
  'orders.read': ['viewer', 'packer', 'clerk', 'manager'],
  'orders.place': ['clerk', 'manager'],
  'shipments.write': ['packer', 'manager'],
  'returns.write': ['packer', 'clerk', 'manager'],
  'stock.write': ['packer', 'manager'],
  'reports.read': ['clerk', 'manager'],
  'audit.read': ['manager'],
} as const satisfies Record<string, readonly Role[]>;
export type Action = keyof typeof ACTIONS;

/** Who may give an order this status. */
const STATUS_ROLES: Record<OrderStatus, readonly Role[]> = {
  placed: ['clerk', 'manager'],
  paid: ['clerk', 'manager'],
  packed: ['packer', 'manager'],
  partly_shipped: ['packer', 'manager'],
  shipped: ['packer', 'manager'],
  delivered: ['packer', 'clerk', 'manager'],
  closed: ['manager'],
  cancelled: ['clerk', 'manager'],
};

export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);

export const may = (role: Role, action: Action): boolean => (ACTIONS[action] as readonly Role[]).includes(role);

export const maySetStatus = (role: Role, status: OrderStatus): boolean => STATUS_ROLES[status]?.includes(role) ?? false;

export function assertMay(role: Role, action: Action): void {
  if (!may(role, action)) throw forbidden(`A ${role} may not do this: ${action}`);
}

export function assertMaySetStatus(role: Role, status: OrderStatus): void {
  if (!maySetStatus(role, status)) throw forbidden(`A ${role} may not make an order ${status}`);
}
