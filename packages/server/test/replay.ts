import * as fs from 'node:fs';
import * as path from 'node:path';
import { readPrices } from '@lowball/core/pricing.ts';
import models from '../../../models.json' with { type: 'json' };
import snapshot from '../../../prices.snapshot.json' with { type: 'json' };
import type { Recorded } from '../openrouter.ts';
import type { PriceBook } from '../prices.ts';

const free = [...new Set([models.scout, ...models.bidders].map((role) => role.dev.model))];

/** OpenRouter's list, as far as we need it. `changes` gives a model another price, or takes it away with null. */
export function modelList(changes: Record<string, string | null> = {}) {
  const all = [
    ...snapshot.data,
    ...free.map((id) => ({ id, context_length: 262_144, supported_parameters: ['tools', 'reasoning'], pricing: { prompt: '0', completion: '0' } })),
  ];
  return all.flatMap((model) => {
    const price = changes[model.id];
    if (price === null) return [];
    return [price === undefined ? model : { ...model, pricing: { prompt: price, completion: price } }];
  });
}

export function bookOf(changes: Record<string, string | null> = {}): PriceBook {
  const list = modelList(changes);
  return {
    source: 'live', savedAt: new Date(), old: false,
    pricesOf: (id) => {
      const model = list.find((entry) => entry.id === id);
      return model ? readPrices(model) : null;
    },
  };
}

type Call = [name: string, input: unknown];
let nextId = 0;

/** A reply in the form OpenRouter sends it. */
export function answer(model: string, calls: Call[], tokens: { in?: number; out?: number; text?: string; cost?: number } = {}): Recorded {
  const tool_calls = calls.map(([name, input]) => ({
    id: `r${++nextId}`, type: 'function', index: 0,
    function: { name, arguments: typeof input === 'string' ? input : JSON.stringify(input) },
  }));
  const { in: input = 1_500, out = 120, text = null, cost = 0 } = tokens;
  return {
    model, status: 200, headers: {},
    body: {
      id: `gen-${++nextId}`, model, object: 'chat.completion', created: 1,
      choices: [{ index: 0, finish_reason: calls.length > 0 ? 'tool_calls' : 'stop', message: { role: 'assistant', content: text, tool_calls } }],
      usage: { prompt_tokens: input, completion_tokens: out, total_tokens: input + out, cost, prompt_tokens_details: { cached_tokens: 0 } },
    },
  };
}

export const busy = (model: string, headers: Record<string, string> = { 'retry-after': '0' }): Recorded => ({
  model, status: 429, headers,
  body: { error: { code: 429, message: 'Provider returned error', metadata: { provider_name: 'Test' } } },
});

/** Plays OpenRouter: each model gives its replies in order. Nothing leaves this computer. */
export function fakeOpenRouter(replies: Recorded[], options: { remaining?: number; changes?: Record<string, string | null> } = {}) {
  const queue = [...replies];
  const sent: Array<Record<string, any>> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: modelList(options.changes) });
    if (url.endsWith('/key')) {
      const remaining = options.remaining ?? 50;
      return Response.json({ data: { free_model_daily_requests: { used: 50 - remaining, limit: 50, remaining } } });
    }
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    const at = queue.findIndex((reply) => reply.model === body.model);
    if (at === -1) throw new Error(`No more replies for ${body.model}`);
    const [reply] = queue.splice(at, 1);
    return new Response(typeof reply!.body === 'string' ? reply!.body : JSON.stringify(reply!.body), { status: reply!.status, headers: { 'content-type': 'application/json', ...reply!.headers } });
  }) as typeof globalThis.fetch;
  return { fetch, sent, left: () => queue.length };
}

/** Real replies, saved by running the command line with LOWBALL_RECORD. */
export const recording = (name: string): Recorded[] =>
  fs.readFileSync(path.join(import.meta.dirname, 'recordings', `${name}.jsonl`), 'utf8')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line) as Recorded);
