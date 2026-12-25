import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, type Request } from '../src/api.ts';
import { run } from '../src/cli.ts';
import type { Order } from '../src/orders.ts';
import { demoDepot, orderThatIs } from './helpers.ts';

function client() {
  const { depot } = demoDepot();
  const call = (method: Request['method'], path: string, role: Request['role'], body?: unknown, query?: Record<string, string>) =>
    handle(depot, { method, path, role, body, ...(query && { query }) });
  return { depot, call };
}

test('takes an order from the clerk to the customer', () => {
  const { call } = client();
  const placed = call('POST', '/orders', 'clerk', { customerId: 'C1', lines: [{ sku: 'MUG-01', quantity: 2 }] });
  assert.equal(placed.status, 201);
  assert.equal((placed.body as Order).id, 'O1');
  assert.equal(call('PATCH', '/orders/O1', 'clerk', { status: 'paid' }).status, 200);
  assert.equal(call('PATCH', '/orders/O1', 'packer', { status: 'packed' }).status, 200);
  assert.equal(call('POST', '/orders/O1/shipments', 'packer').status, 201);
  assert.equal(call('POST', '/shipments/S1/arrived', 'packer').status, 201);
  assert.equal(call('POST', '/orders/O1/returns', 'packer', { lines: [{ sku: 'MUG-01', quantity: 1 }] }).status, 201);
  const { body } = call('GET', '/orders/O1', 'viewer');
  const { status, shipments, returns } = body as { status: string; shipments: unknown[]; returns: unknown[] };
  assert.deepEqual([status, shipments.length, returns.length], ['delivered', 1, 1]);
});

test('says no to the wrong role', () => {
  const { call } = client();
  assert.equal(call('POST', '/orders', 'packer', { customerId: 'C1', lines: [] }).status, 403);
  assert.equal(call('GET', '/reports/overview', 'viewer').status, 403);
  assert.equal(call('GET', '/audit', 'clerk').status, 403);
});

test('explains what is wrong with a request', () => {
  const { depot, call } = client();
  orderThatIs(depot, 'placed');
  assert.equal(call('GET', '/orders/O9', 'viewer').status, 404);
  assert.equal(call('GET', '/nothing', 'viewer').status, 404);
  assert.equal(call('PATCH', '/orders', 'viewer').status, 405);
  assert.equal(call('PATCH', '/orders/O1', 'manager', { status: 'packed' }).status, 409);
  assert.equal(call('PATCH', '/orders/O1', 'manager', { status: 'shipped' }).status, 400);
  assert.equal(call('PATCH', '/orders/O1', 'manager', { status: 'lost' }).status, 400);
  assert.equal(call('POST', '/orders', 'clerk', { customerId: 'C1', lines: [{ sku: 'MUG-01', quantity: '2' }] }).status, 400);
  assert.equal(call('POST', '/orders', 'clerk').status, 400);
});

test('finds products and orders', () => {
  const { depot, call } = client();
  orderThatIs(depot, 'placed');
  orderThatIs(depot, 'paid');
  const products = call('GET', '/products', 'viewer', undefined, { search: 'tea' }).body as Array<{ sku: string }>;
  assert.deepEqual(products.map(({ sku }) => sku), ['BOOK-22', 'POT-07', 'TEA-10']);
  const paid = call('GET', '/orders', 'viewer', undefined, { status: 'paid' }).body as Order[];
  assert.deepEqual(paid.map(({ id }) => id), ['O2']);
});

test('the audit log can be searched by id', () => {
  const { depot, call } = client();
  orderThatIs(depot, 'shipped');
  const texts = (call('GET', '/audit', 'manager', undefined, { about: 'O1' }).body as Array<{ text: string }>).map(({ text }) => text);
  assert.ok(texts.includes('O1 went from packed to shipped'));
  assert.ok(texts.includes('S1 for O1 left with Postbox'));
  assert.ok(texts.every((text) => /\bO1\b/.test(text)));
});

test('the command line prints reports', () => {
  const { depot } = demoDepot();
  orderThatIs(depot, 'paid', [{ sku: 'MUG-01', quantity: 2 }]);
  assert.match(run(depot, ['report']), /^to send +1 +34\.90$/m);
  assert.match(run(depot, ['stock']), /^MUG-01 +100 \(2 held\) Blue mug$/m);
  assert.match(run(depot, ['invoice', 'O1']), /Total +34\.90$/);
  assert.equal(run(depot, ['receive', 'MUG-01', '5']), 'MUG-01: 105');
  assert.match(run(depot, []), /^Use it like this/);
});
