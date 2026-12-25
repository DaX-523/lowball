import * as fs from 'node:fs';
import { z } from 'zod';
import type { Connection } from './models.ts';

const Free = z.object({ data: z.object({ free_model_daily_requests: z.object({ used: z.number(), limit: z.number(), remaining: z.number() }) }) });
const Usage = z.object({ data: z.object({ usage: z.number() }) });

export type FreeRequests = { used: number; limit: number; remaining: number };

/** How many free requests are left today. null if OpenRouter does not say. Asking is not a model call, so it uses none. */
export async function freeRequests(connection: Connection): Promise<FreeRequests | null> {
  return (await aboutKey(connection, Free))?.data.free_model_daily_requests ?? null;
}

/** What OpenRouter has charged this key so far, in dollars. It is the check on our own meter. */
export async function keyUsage(connection: Connection): Promise<number | null> {
  return (await aboutKey(connection, Usage))?.data.usage ?? null;
}

async function aboutKey<T>({ apiKey, fetch = globalThis.fetch }: Connection, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    return schema.parse(await response.json());
  } catch {
    return null;
  }
}

export type Recorded = { model: string; status: number; headers: Record<string, string>; body: unknown };

const KEEP_HEADERS = ['retry-after', 'x-ratelimit-reset'];

/**
 * Saves every model reply to a file, one line each, so tests can replay them without spending
 * requests. Only the parts a replay needs are kept: no key, no prompt and no account ids.
 */
export function recordTo(file: string, fetch: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (!String(input).endsWith('/chat/completions') || typeof init?.body !== 'string') return response;
    const text = await response.text();
    const headers = Object.fromEntries(KEEP_HEADERS.flatMap((name) => {
      const value = response.headers.get(name);
      return value === null ? [] : [[name, value]];
    }));
    const { model } = JSON.parse(init.body) as { model: string };
    const reply: Recorded = { model, status: response.status, headers, body: keepNeeded(text) };
    fs.appendFileSync(file, `${JSON.stringify(reply)}\n`);
    return new Response(text, { status: response.status, headers: { ...headers, 'content-type': 'application/json' } });
  };
}

function keepNeeded(text: string): unknown {
  let body: Record<string, any>;
  try {
    body = JSON.parse(text);
  } catch {
    return text;
  }
  const { id, model, object, created, choices, usage, error } = body;
  if (error) return { error: { code: error.code, message: error.message, metadata: { provider_name: error.metadata?.provider_name } } };
  return { id, model, object, created, choices, usage };
}
