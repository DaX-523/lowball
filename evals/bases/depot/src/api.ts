import { cell } from './csv.ts';
import type { Depot } from './depot.ts';
import { DepotError, HTTP_STATUS, invalid } from './errors.ts';
import { assertMay, assertMaySetStatus, type Role } from './permissions.ts';
import { ORDER_STATUSES, type OrderStatus } from './status.ts';

export type Request = { method: 'GET' | 'POST' | 'PATCH'; path: string; role: Role; query?: Record<string, string>; body?: unknown };
export type Response = { status: number; body: unknown };
type Context = Request & { depot: Depot; ids: string[] };
type Handler = (context: Context) => unknown;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function bodyOf({ body }: Request): Record<string, unknown> {
  if (!isRecord(body)) throw invalid('The body has to be an object');
  return body;
}

function text(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== 'string') throw invalid(`${name} has to be text`);
  return value;
}

const optionalText = (body: Record<string, unknown>, name: string) => (body[name] === undefined ? undefined : text(body, name));

function whole(body: Record<string, unknown>, name: string): number {
  const value = body[name];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid(`${name} has to be a whole number`);
  return value;
}

function linesOf(body: Record<string, unknown>): Array<{ sku: string; quantity: number }> {
  if (!Array.isArray(body.lines)) throw invalid('lines has to be a list');
  return body.lines.map((line) => {
    if (!isRecord(line)) throw invalid('Each line has to be an object');
    return { sku: text(line, 'sku'), quantity: whole(line, 'quantity') };
  });
}

function statusOf(value: string | undefined): OrderStatus | undefined {
  if (value === undefined) return undefined;
  const status = ORDER_STATUSES.find((entry) => entry === value);
  if (!status) throw invalid(`There is no status ${cell(value)}`);
  return status;
}

/** Statuses that a person sets by hand. The others follow from what happens to the parcels. */
const BY_HAND: readonly OrderStatus[] = ['paid', 'packed', 'closed', 'cancelled'];

/** `:id` stands for one part of the path. */
const ROUTES: Array<[Request['method'], string, Handler]> = [
  ['GET', '/products', ({ depot, role, query }) => {
    assertMay(role, 'catalog.read');
    return query?.search ? depot.catalog.search(query.search) : depot.catalog.list();
  }],
  ['PATCH', '/products/:id', (context) => {
    assertMay(context.role, 'catalog.write');
    context.depot.catalog.setPrice(context.ids[0]!, whole(bodyOf(context), 'price'));
    return context.depot.catalog.get(context.ids[0]!);
  }],
  ['GET', '/customers/:id', ({ depot, role, ids }) => {
    assertMay(role, 'customers.read');
    return depot.customers.get(ids[0]!);
  }],
  ['POST', '/customers', (context) => {
    assertMay(context.role, 'customers.write');
    const body = bodyOf(context);
    const taxNumber = optionalText(body, 'taxNumber');
    return context.depot.customers.add({ name: text(body, 'name'), email: text(body, 'email'), country: text(body, 'country'), ...(taxNumber && { taxNumber }) });
  }],
  ['GET', '/orders', ({ depot, role, query }) => {
    assertMay(role, 'orders.read');
    const status = statusOf(query?.status);
    return depot.orders.list({ ...(status && { status }), ...(query?.customer && { customerId: query.customer }) });
  }],
  ['POST', '/orders', (context) => {
    assertMay(context.role, 'orders.place');
    const body = bodyOf(context);
    return context.depot.orders.place({ customerId: text(body, 'customerId'), lines: linesOf(body), coupon: optionalText(body, 'coupon'), note: optionalText(body, 'note') });
  }],
  ['GET', '/orders/:id', ({ depot, role, ids }) => {
    assertMay(role, 'orders.read');
    return { ...depot.orders.get(ids[0]!), shipments: depot.shipments.forOrder(ids[0]!), returns: depot.returns.forOrder(ids[0]!) };
  }],
  ['PATCH', '/orders/:id', (context) => {
    const status = statusOf(text(bodyOf(context), 'status'))!;
    if (!BY_HAND.includes(status)) throw invalid(`Nobody sets the status ${status} by hand`);
    assertMaySetStatus(context.role, status);
    const { orders } = context.depot;
    return status === 'cancelled' ? orders.cancel(context.ids[0]!) : orders.move(context.ids[0]!, status);
  }],
  ['POST', '/orders/:id/shipments', ({ depot, role, ids }) => {
    assertMay(role, 'shipments.write');
    return depot.shipments.ship(ids[0]!);
  }],
  ['POST', '/shipments/:id/arrived', ({ depot, role, ids }) => {
    assertMay(role, 'shipments.write');
    return depot.shipments.arrived(ids[0]!);
  }],
  ['POST', '/orders/:id/returns', (context) => {
    assertMay(context.role, 'returns.write');
    const body = bodyOf(context);
    return context.depot.returns.receive(context.ids[0]!, linesOf(body));
  }],
  ['POST', '/stock/:id', (context) => {
    assertMay(context.role, 'stock.write');
    context.depot.catalog.get(context.ids[0]!);
    context.depot.stock.receive(context.ids[0]!, whole(bodyOf(context), 'quantity'));
    return { sku: context.ids[0]!, onHand: context.depot.stock.onHand(context.ids[0]!) };
  }],
  ['GET', '/reports/overview', ({ depot, role }) => {
    assertMay(role, 'reports.read');
    return depot.reports.overview();
  }],
  ['GET', '/reports/days', ({ depot, role }) => {
    assertMay(role, 'reports.read');
    return depot.reports.days();
  }],
  ['GET', '/audit', ({ depot, role, query }) => {
    assertMay(role, 'audit.read');
    return depot.audit.list(query?.about ? { about: query.about } : {});
  }],
];

function match(pattern: string, path: string): string[] | null {
  const [wanted, given] = [pattern.split('/'), path.split('/')];
  if (wanted.length !== given.length) return null;
  const ids: string[] = [];
  for (const [index, part] of wanted.entries()) {
    if (part.startsWith(':')) ids.push(decodeURIComponent(given[index]!));
    else if (part !== given[index]) return null;
  }
  return ids;
}

/** Answers one request. Errors of ours become a status, and everything else is a bug and goes on up. */
export function handle(depot: Depot, request: Request): Response {
  const found = ROUTES.flatMap(([method, pattern, handler]) => {
    const ids = match(pattern, request.path);
    return ids ? [{ method, handler, ids }] : [];
  });
  if (found.length === 0) return { status: 404, body: { error: 'There is nothing here' } };
  const route = found.find(({ method }) => method === request.method);
  if (!route) return { status: 405, body: { error: `${request.method} does not work here` } };
  try {
    return { status: request.method === 'POST' ? 201 : 200, body: route.handler({ ...request, depot, ids: route.ids }) };
  } catch (error) {
    if (error instanceof DepotError) return { status: HTTP_STATUS[error.code], body: { error: error.message } };
    throw error;
  }
}
