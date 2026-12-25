import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import models from '../../../models.json' with { type: 'json' };
import snapshot from '../../../prices.snapshot.json' with { type: 'json' };
import { pricesOf } from '../../core/test/helpers.ts';
import { loadPrices, PRICE_URL } from '../prices.ts';
import { tempDir } from './helpers.ts';

const HOUR = 60 * 60_000;
const terra = models.bidders[1]!.model;
const START = Date.parse(snapshot.savedAt) + 10 * 24 * HOUR;

/** The snapshot's list, with another input price for Terra so that the source of a price can be seen. */
const list = (input = '0.000003') => ({
  data: snapshot.data.map((model) => (model.id === terra ? { ...model, pricing: { ...model.pricing, prompt: input } } : model)),
  total_count: 4,
});
const answers = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const offline = () => vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed'); });
const inputOf = (book: Awaited<ReturnType<typeof loadPrices>>) => book.pricesOf(terra)?.input;

describe('the 24-hour cache', () => {
  it('loads the live list once, then uses the saved copy until it is 24 hours old', async () => {
    const home = path.join(tempDir(), 'not-there-yet');
    const fetch = answers(list());
    const first = await loadPrices({ home, fetch, now: () => START });
    expect(first).toMatchObject({ source: 'live', old: false, savedAt: new Date(START) });
    expect(inputOf(first)).toBe(3_000_000);
    expect(fetch.mock.calls[0]?.[0]).toBe(PRICE_URL);

    const later = await loadPrices({ home, fetch, now: () => START + 24 * HOUR - 1 });
    expect(later).toMatchObject({ source: 'cache', old: false, savedAt: new Date(START) });
    expect(later.pricesOf(terra)).toEqual(first.pricesOf(terra));
    expect(fetch).toHaveBeenCalledTimes(1);

    const changed = answers(list('0.000004'));
    const nextDay = await loadPrices({ home, fetch: changed, now: () => START + 24 * HOUR });
    expect([nextDay.source, inputOf(nextDay)]).toEqual(['live', 4_000_000]);
    expect(fs.readdirSync(home)).toEqual(['prices.json']); // No drafts are left behind.
  });

  it('a new job asks for the list again, and uses the copy only when there is no answer', async () => {
    const home = tempDir();
    await loadPrices({ home, fetch: answers(list()), now: () => START });
    const soon = { home, fresh: true, now: () => START + HOUR };
    expect(await loadPrices({ ...soon, fetch: offline() })).toMatchObject({ source: 'cache', old: false });
    const book = await loadPrices({ ...soon, fetch: answers(list('0.000004')) });
    expect([book.source, inputOf(book)]).toEqual(['live', 4_000_000]);
    // The new list is the saved copy now.
    expect(inputOf(await loadPrices({ home, fetch: offline(), now: () => START + HOUR }))).toBe(4_000_000);
  });

  it.each([
    ['is broken', '{"savedAt": "2027-01-0'],
    ['is empty', JSON.stringify({ savedAt: new Date(START).toISOString(), data: [] })],
    ['is dated in the future', JSON.stringify({ savedAt: new Date(START + HOUR).toISOString(), data: snapshot.data })],
  ])('loads again when the saved copy %s', async (_why, content) => {
    const home = tempDir();
    fs.writeFileSync(path.join(home, 'prices.json'), content);
    expect((await loadPrices({ home, fetch: answers(list()), now: () => START })).source).toBe('live');
  });

  it('still gives live prices when the copy cannot be saved', async () => {
    const home = path.join(tempDir(), 'a-file');
    fs.writeFileSync(home, '');
    const book = await loadPrices({ home, fetch: answers(list()), now: () => START });
    expect([book.source, inputOf(book)]).toEqual(['live', 3_000_000]);
  });
});

describe('when the live list cannot be loaded', () => {
  it.each([
    ['there is no network', offline],
    ['the server has a problem', () => answers('busy', 503)],
    ['the answer is a web page', () => answers('<!doctype html>')],
    ['the list is empty', () => answers({ data: [] })],
    ['only the first page came', () => answers({ ...list(), links: { next: '/api/v1/models?page=2' } })],
    ['the format has changed', () => answers({ data: [{ id: terra, price: 1 }] })],
  ])('uses the snapshot: %s', async (_why, fetch) => {
    const home = tempDir();
    const book = await loadPrices({ home, fetch: fetch(), now: () => START });
    expect(book).toMatchObject({ source: 'snapshot', old: true, savedAt: new Date(snapshot.savedAt) });
    for (const id of [models.scout, ...models.bidders].map((role) => role.model)) expect(book.pricesOf(id)).toEqual(pricesOf(id));
    expect(fs.readdirSync(home)).toEqual([]); // A bad answer is never saved.
  });

  it('prefers an old copy to the snapshot, but only if the copy is newer', async () => {
    const home = tempDir();
    const save = (at: number) =>
      fs.writeFileSync(path.join(home, 'prices.json'), JSON.stringify({ savedAt: new Date(at).toISOString(), data: list().data }));
    save(START - 48 * HOUR);
    expect(await loadPrices({ home, fetch: offline(), now: () => START })).toMatchObject({ source: 'cache', old: true });
    save(Date.parse(snapshot.savedAt) - HOUR);
    expect(await loadPrices({ home, fetch: offline(), now: () => START })).toMatchObject({ source: 'snapshot', old: true });
  });
});

it('gives no price to a model that cannot bid, and leaves the others alone', async () => {
  const { data } = list();
  const broken = [
    { ...data[0]!, id: 'no-tools', supported_parameters: ['max_tokens'] },
    { ...data[0]!, id: 'no-price', pricing: {} },
    { ...data[0]!, id: 'router', pricing: { prompt: '-1', completion: '-1' } },
    { ...data[0]!, id: 'odd', supported_parameters: 'tools' },
    'nonsense',
  ];
  const book = await loadPrices({ home: tempDir(), fetch: answers({ data: [...broken, ...data] }), now: () => START });
  for (const id of ['no-tools', 'no-price', 'router', 'odd', 'gone']) expect(book.pricesOf(id), id).toBeNull();
  expect(inputOf(book)).toBe(3_000_000);
  expect(book.pricesOf(models.scout.model)?.raised.length).toBe(1); // Haiku's higher price for long input survives the cache.
});
