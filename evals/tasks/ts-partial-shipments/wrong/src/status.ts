/** The life of an order. `closed` means that the time for returns is over. */
export const ORDER_STATUSES = ['placed', 'paid', 'packed', 'partly_shipped', 'shipped', 'delivered', 'closed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ['paid', 'cancelled'],
  paid: ['packed', 'cancelled'],
  packed: ['partly_shipped', 'shipped', 'cancelled'],
  partly_shipped: ['shipped'],
  shipped: ['delivered'],
  delivered: ['closed'],
  closed: [],
  cancelled: [],
};

export const canMove = (from: OrderStatus, to: OrderStatus): boolean => NEXT[from].includes(to);

/** Nothing can happen to these any more. */
export const isFinal = (status: OrderStatus): boolean => NEXT[status].length === 0;

export const nextStatuses = (status: OrderStatus): readonly OrderStatus[] => NEXT[status];
