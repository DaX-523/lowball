/**
 * The real server, database, sandbox and meter, with real model replies that were recorded earlier.
 * Nothing is sent to a model, so it costs nothing. `npm run recorded` starts it.
 *
 * The scout and the bids are the ones that three free models sent on 25 Dec 2026. The work is from
 * the paid run on the same day, whichever bid you take. --heavy says that each of those replies
 * was much longer than it was, so that a deal runs into its limit.
 */
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { openLowball } from '../main.ts';
import { modelList, recording } from './replay.ts';
import { tempDir } from './helpers.ts';

type Body = { model: string; max_tokens: number; messages: Array<{ role: string }>; tools?: Array<{ function: { name: string; description: string } }> };

const HEAVY_TOKENS = 1_100;

export function recordedOpenRouter(options: { delayMs?: number; heavy?: boolean; /** Called before each reply of the agent. A test can hold it back here. */ hold?: (turn: number) => Promise<void> } = {}): typeof globalThis.fetch {
  const scout = recording('scout-lightning');
  const bids = recording('bids-free-models');
  const work = recording('paid-deepseek').slice(3);
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: modelList() });
    if (url.endsWith('/key')) return Response.json({ data: { free_model_daily_requests: { used: 0, limit: 50, remaining: 50 } } });
    const body = JSON.parse(String(init?.body)) as Body;
    await sleep(options.delayMs ?? 0, undefined, { signal: init?.signal ?? undefined });
    const tools = new Map(body.tools?.map((tool) => [tool.function.name, tool.function.description]));
    // The request says how far the job is, so this also works after a restart.
    const turn = body.messages.filter((message) => message.role === 'assistant').length;
    const list = tools.has('submit_brief') ? scout : tools.has('submit_bid') ? bids.filter((reply) => reply.model === body.model) : work;
    const reply = structuredClone(list[Math.min(turn, list.length - 1)]!.body) as any;
    reply.usage.cost = 0;
    if (list === work) {
      await options.hold?.(turn);
      // Never more than was asked for, because a real provider stops there too.
      if (options.heavy) reply.usage.completion_tokens = Math.min(HEAVY_TOKENS, body.max_tokens - 1);
      const finish = reply.choices[0].message.tool_calls?.find((call: any) => call.function.name === 'finish');
      if (finish) finish.function.arguments = JSON.stringify(withIdsOf(tools.get('finish')!, JSON.parse(finish.function.arguments)));
    }
    return Response.json(reply);
  }) as typeof globalThis.fetch;
}

/** The recorded agent had other item ids. It fixed the bug and added tests, and nothing else. */
function withIdsOf(description: string, report: { items: Array<{ note?: string }> }) {
  const ids = [...description.matchAll(/"id":"([^"]+)"/g)].map((match) => match[1]!);
  const items = ids.map((id, index) =>
    index === 0 ? { ...report.items[0], id, status: 'done' }
    : /test/i.test(id) ? { ...report.items[1], id, status: 'done' }
    : { id, status: 'not_done', note: 'The recorded run did not do this.' });
  return { ...report, items };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { home: { type: 'string' }, port: { type: 'string' }, delay: { type: 'string' }, heavy: { type: 'boolean' } } });
  const home = values.home ?? path.join(tempDir(), 'home');
  const server = await openLowball({
    connection: { apiKey: 'recorded', fetch: recordedOpenRouter({ delayMs: Number(values.delay ?? 700), heavy: values.heavy ?? false }) },
    dev: true, home, port: Number(values.port ?? 4142), retryDelayMs: 0,
  });
  console.log(`Recorded replies, no model calls. Open this link:\n\n  ${server.url}\n`);
  process.once('SIGINT', () => void server.close().then(() => process.exit(0)));
}
