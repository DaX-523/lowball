import type { JobState } from '@lowball/core/events.ts';

export type Setup = {
  testPrices: boolean;
  models: Array<{ name: string; role: 'scout' | 'bidder' }>;
  notes: string[];
  repos: string[];
  free: { used: number; limit: number; remaining: number } | null;
  /** For paid jobs, in any 24 hours. Amounts are micro-dollars. */
  limits: { jobs: number; jobsLeft: number; nextJobAt: number | null; money: number; moneyLeft: number } | null;
};
export type JobLine = { id: string; repo: string; job: string; state: JobState; createdAt: number };
export type RepoLine = { name: string; branch: string | null; dirty: boolean };

/** Relative to the page, because its path holds the token. */
const at = (path: string) => new URL(`api/${path}`, document.baseURI.split('#')[0]);

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(at(path), init);
  } catch {
    throw new Error('Lowball does not answer. Check that it is still running in the terminal.');
  }
  if (response.status === 403) throw new Error('This link is old. Open the new link that Lowball printed in the terminal.');
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? 'Something went wrong in Lowball. The terminal says more.');
  return body;
}

export const get = <T>(path: string) => ask<T>(path);
export const post = <T = unknown>(path: string, body: unknown = {}) =>
  ask<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function socketUrl(job: string, after: number): URL {
  const url = new URL(`ws?job=${encodeURIComponent(job)}&after=${after}`, document.baseURI.split('#')[0]);
  url.protocol = 'ws:';
  return url;
}
