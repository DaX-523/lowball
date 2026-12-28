import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { parseAmount, type Micros } from '@lowball/core/money.ts';
import { Store } from './db.ts';
import { startServer, type LocalServer } from './http.ts';
import type { Connection } from './models.ts';
import { recordTo } from './openrouter.ts';
import { Runner } from './runner.ts';
import { DEFAULT_LIMITS, limitsFrom, Wallet, type Limits } from './wallet.ts';
import { defaultHome } from './workspace.ts';

export const WEB_ROOT = path.resolve(import.meta.dirname, '../web/dist');
const PORT = 4141;

export type LowballOptions = { connection: Omit<Connection, 'wallet'>; /** For 24 hours, with paid models. Without it, the strict ones hold. */ limits?: Limits; dev: boolean; home: string; port: number; webRoot?: string; retryDelayMs?: number; onlyModel?: string | undefined; cap?: Micros | undefined };

/** The database first, because its lock keeps a second server away from jobs that are still running. */
export async function openLowball({ port, webRoot = WEB_ROOT, limits = DEFAULT_LIMITS, connection, ...options }: LowballOptions): Promise<LocalServer> {
  const store = new Store(options.home);
  let wallet: Wallet | undefined;
  try {
    // Free models spend nothing, so there is nothing to guard.
    if (!options.dev) wallet = new Wallet(options.home, limits);
    const runner = new Runner({ ...options, connection: { ...connection, wallet }, store });
    await runner.restore();
    const server = await startServer({ runner, store, webRoot, port });
    return {
      ...server,
      close: async () => {
        await server.close();
        await runner.close();
        wallet?.close();
        store.close();
      },
    };
  } catch (error) {
    wallet?.close();
    store.close();
    throw error;
  }
}

if (import.meta.main) {
  const { OPENROUTER_API_KEY: apiKey, LOWBALL_DEV, LOWBALL_RECORD, LOWBALL_PORT, LOWBALL_MODEL, LOWBALL_CAP } = process.env;
  try {
    if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set. Put it in .env in the lowball folder.');
    if (!existsSync(path.join(WEB_ROOT, 'index.html'))) throw new Error('The web page is not built yet. Run: npm run build');
    const dev = LOWBALL_DEV === '1';
    if (dev && LOWBALL_MODEL) throw new Error('LOWBALL_MODEL is a paid model, so it does not go with LOWBALL_DEV=1.');
    const cap = LOWBALL_CAP ? parseAmount(LOWBALL_CAP) : undefined;
    if (cap === null || cap === 0) throw new Error(`"${LOWBALL_CAP}" is not an amount. Try LOWBALL_CAP=0.05`);
    const server = await openLowball({
      connection: { apiKey, ...(LOWBALL_RECORD && { fetch: recordTo(LOWBALL_RECORD) }) },
      limits: limitsFrom(process.env), dev, home: defaultHome(), port: Number(LOWBALL_PORT) || PORT, onlyModel: LOWBALL_MODEL || undefined, cap,
      ...(dev && { retryDelayMs: 5_000 }),
    });
    console.log(`Lowball is running${dev ? ' with free models and test prices' : ''}. Open this link:\n\n  ${server.url}\n\nThe link holds a secret, so do not share it. Press Ctrl+C to stop.`);
    process.once('SIGINT', () => {
      console.log('\nStopping. Jobs that are running are paused, and you can carry on with them next time.');
      void server.close().then(() => process.exit(0));
    });
  } catch (error) {
    const busy = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
    console.error(busy ? `Port ${Number(LOWBALL_PORT) || PORT} is taken. Choose another one with LOWBALL_PORT.` : error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
