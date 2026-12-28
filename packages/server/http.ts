import { serve, upgradeWebSocket } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { NotNow, type Runner } from './runner.ts';
import { SandboxError } from './sandbox.ts';
import type { Store } from './db.ts';
import { LimitReached } from './wallet.ts';
import { describeRepo, WorkspaceError } from './workspace.ts';

const HOST = '127.0.0.1';

const amount = z.number().int().positive().max(1_000_000_000);
const Kind = z.enum(['tests', 'docs', 'cleanup']);
const bodies = {
  create: z.object({ repo: z.string().trim().min(1).max(4_000), job: z.string().trim().min(1).max(20_000) }),
  offer: z.object({ model: z.string(), amount, locked: z.array(Kind).max(3) }),
  take: z.union([z.object({ model: z.string() }), z.object({ counter: z.number().int().min(1) })]),
  install: z.object({ run: z.boolean() }),
  stop: z.object({ now: z.boolean() }),
  choose: z.discriminatedUnion('do', [
    z.object({ do: z.literal('add'), amount }), z.object({ do: z.literal('again') }), z.object({ do: z.literal('keep') }), z.object({ do: z.literal('undo') }),
  ]),
};

export type ServerOptions = { runner: Runner; store: Store; webRoot: string; port?: number; token?: string };
export type LocalServer = { url: string; port: number; token: string; close: () => Promise<void> };

/**
 * Only for this computer, and only for the page that Lowball itself opened. Any web page can send
 * requests to 127.0.0.1, so three things are checked on every request and on the WebSocket:
 * - the token, which only the printed link has. It is part of every path, so a reload keeps it and
 *   no cookie has to carry it. Cookies on 127.0.0.1 are shared by all ports.
 * - the Host header, because a site can point its own name at 127.0.0.1
 * - the Origin header, which the browser sets and a page cannot fake
 */
export function makeApp({ runner, store, webRoot, token }: ServerOptions & { token: string }, port: () => number): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const hosts = [`${HOST}:${port()}`, `localhost:${port()}`];
    const host = c.req.header('host') ?? '';
    if (!hosts.includes(host)) return c.text('Wrong host.', 403);
    const origin = c.req.header('origin');
    // A browser leaves Origin out when the user opens a link. For anything that changes something,
    // and for a WebSocket, it always sends it.
    const quiet = (c.req.method === 'GET' || c.req.method === 'HEAD') && c.req.header('upgrade') === undefined;
    if (origin === undefined ? !quiet : origin !== `http://${host}`) return c.text('Wrong origin.', 403);
    if (!sameText(/^\/t\/([^/]+)\//.exec(c.req.path)?.[1] ?? '', token)) return c.text('Open the link that Lowball printed in the terminal.', 403);
    await next();
    if (c.req.header('upgrade') === undefined) {
      c.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Referrer-Policy', 'no-referrer');
      c.header('Cache-Control', 'no-store');
    }
  });
  app.onError((error, c) => {
    if (error instanceof NotNow || error instanceof LimitReached || error instanceof WorkspaceError || error instanceof SandboxError) return c.json({ error: error.message }, 409);
    console.error(error);
    return c.json({ error: error.message }, 500);
  });

  const api = new Hono();
  api.use('*', bodyLimit({ maxSize: 64 * 1024 }));
  const read = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> => {
    const body = schema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new NotNow(`That did not fit: ${z.prettifyError(body.error)}`);
    return body.data;
  };
  const id = (c: Context) => c.req.param('id')!;
  const done = (c: Context) => c.json({ ok: true });

  api.get('/setup', async (c) => {
    const repos = [...new Set(store.list().map((job) => job.repo))].slice(0, 8);
    return c.json({ ...(await runner.setup()), repos });
  });
  api.get('/repo', async (c) => {
    const { name, branch, dirty } = await describeRepo(c.req.query('path') ?? '');
    return c.json({ name, branch, dirty });
  });
  api.get('/jobs', (c) => c.json(store.list().map(({ id: jobId, repo, job, state, createdAt }) => ({ id: jobId, repo: repo.split('/').at(-1), job, state, createdAt }))));
  api.post('/jobs', async (c) => c.json({ id: await runner.create(await read(c, bodies.create)) }));
  api.post('/jobs/:id/offer', async (c) => { runner.offer(id(c), await read(c, bodies.offer)); return done(c); });
  api.post('/jobs/:id/take', async (c) => { runner.take(id(c), await read(c, bodies.take)); return done(c); });
  api.post('/jobs/:id/install', async (c) => { runner.install(id(c), (await read(c, bodies.install)).run); return done(c); });
  api.post('/jobs/:id/stop', async (c) => { await runner.stop(id(c), (await read(c, bodies.stop)).now); return done(c); });
  api.post('/jobs/:id/choose', async (c) => { await runner.choose(id(c), await read(c, bodies.choose)); return done(c); });
  api.post('/jobs/:id/apply', async (c) => { await runner.apply(id(c)); return done(c); });
  api.post('/jobs/:id/throw-away', async (c) => { await runner.throwAway(id(c)); return done(c); });
  app.route('/t/:token/api', api);

  app.get('/t/:token/ws', upgradeWebSocket((c) => {
    let stop = () => {};
    return {
      onOpen: (_event, ws) => {
        try {
          // The client says which event it saw last, so it gets each one exactly once.
          stop = runner.listen(c.req.query('job') ?? '', Number(c.req.query('after')) || 0, (event) => ws.send(JSON.stringify(event)));
        } catch (error) {
          ws.close(4004, error instanceof Error ? error.message : 'No such job');
        }
      },
      onClose: () => stop(),
      onError: () => stop(),
    };
  }));

  app.get('/t/:token/*', serveStatic({ root: webRoot, rewriteRequestPath: (path) => path.replace(/^\/t\/[^/]+/, '') }));
  return app;
}

/** Takes the same time for every wrong token. */
function sameText(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

export function startServer(options: ServerOptions): Promise<LocalServer> {
  const token = options.token ?? randomBytes(24).toString('base64url');
  let port = options.port ?? 0;
  const app = makeApp({ ...options, token }, () => port);
  // The page never sends anything over the socket, so one small message is already too much.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname: HOST, port, websocket: { server: sockets } }, (info: AddressInfo) => {
      port = info.port;
      resolve({
        port, token, url: `http://${HOST}:${port}/t/${token}/`,
        close: () => new Promise((closed) => {
          for (const socket of sockets.clients) socket.terminate();
          server.close(() => closed());
          if ('closeAllConnections' in server) server.closeAllConnections();
        }),
      });
    });
    server.on('error', reject);
  });
}
