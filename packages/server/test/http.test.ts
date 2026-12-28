import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { JobState, NumberedEvent } from '@lowball/core/events.ts';
import { addEvents, EMPTY_VIEW, type JobView } from '@lowball/core/view.ts';
import type { LocalServer } from '../http.ts';
import { openLowball, type LowballOptions } from '../main.ts';
import { connectDocker } from '../sandbox.ts';
import { Wallet } from '../wallet.ts';
import { gitIn, makeRepo, sampleFiles, snapshot, tempDir } from './helpers.ts';
import { modelList, recording } from './replay.ts';
import { recordedOpenRouter } from './serve-recorded.ts';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Target = Pick<LocalServer, 'url'>;

async function open(options: Parameters<typeof recordedOpenRouter>[0] = {}, home = tempDir(), other: Partial<LowballOptions> = {}) {
  const webRoot = tempDir();
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<title>Lowball</title>');
  const server = await openLowball({ connection: { apiKey: 'sk-or-secret', fetch: recordedOpenRouter(options) }, dev: true, home, port: 0, webRoot, retryDelayMs: 0, ...other });
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await server.close(); } };
  cleanups.push(close);
  return { ...server, close, home };
}

const post = async ({ url }: Target, to: string, body: unknown = {}) => {
  const response = await fetch(`${url}api/${to}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: new URL(url).origin } });
  return { status: response.status, body: (await response.json()) as any };
};

/** What the page does: it follows the events and builds the view from them. */
function follow({ url }: Target, job: string, from: JobView = EMPTY_VIEW) {
  const socket = new WebSocket(`${url.replace('http', 'ws')}ws?job=${job}&after=${from.seq}`, { origin: new URL(url).origin });
  const all: NumberedEvent[] = [];
  let view = from;
  let wake = () => {};
  socket.on('message', (data) => {
    const event = JSON.parse(String(data)) as NumberedEvent;
    all.push(event);
    view = addEvents(view, [event]);
    wake();
  });
  cleanups.push(() => socket.terminate());
  const until = async (what: (view: JobView) => boolean, ms = 45_000) => {
    const end = Date.now() + ms;
    while (!what(view)) {
      if (Date.now() > end) throw new Error(`Still ${view.state}: ${JSON.stringify(view.why ?? view.paused ?? view.steps.at(-1))}`);
      await new Promise<void>((resolve) => { wake = resolve; setTimeout(resolve, 250); });
    }
    return view;
  };
  return { all, until, state: (state: JobState) => until((now) => now.state === state), view: () => view, close: () => socket.close() };
}

async function begin(server: Target, repo = makeRepo(sampleFiles())) {
  const { body, status } = await post(server, 'jobs', { repo, job: 'Users are logged out after a few seconds' });
  expect([status, body.error]).toEqual([200, undefined]);
  return { repo, id: body.id as string, screen: follow(server, body.id) };
}

/** What the user saw at every moment: spent and held together are never above the limit. */
function neverOver(events: NumberedEvent[]) {
  const meters = events.flatMap(({ event }) => (event.type === 'meter' ? [event] : []));
  expect(meters.some((meter) => meter.reserved > 0)).toBe(true);
  for (const { spent, reserved, limit } of meters) expect(spent + reserved).toBeLessThanOrEqual(limit);
  return meters;
}

const [cheap, flint, nemotron] = ['nvidia/nemotron-3.5-lightning:free', 'recursive/flint-v1.1:free', 'nvidia/nemotron-3.5-super-vl:free'] as const;

describe('who may talk to the server', () => {
  /** Node's own fetch does not let us lie about the Host header. */
  const ask = (port: number, at: string, headers: Record<string, string>, method = 'GET') =>
    new Promise<number>((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: at, method, headers }, (response) => { response.resume(); resolve(response.statusCode!); });
      request.on('upgrade', (_response, socket) => { socket.destroy(); resolve(101); });
      request.on('error', reject);
      request.end(method === 'POST' ? '{}' : undefined);
    });

  it('refuses a wrong token, Host or Origin, on pages, on the API and on the WebSocket', async () => {
    const { port, token } = await open();
    const host = `127.0.0.1:${port}`;
    const origin = `http://${host}`;
    const upgrade = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' };
    const page = `/t/${token}/`;
    const socket = `/t/${token}/ws?job=x`;

    // What the page itself does.
    expect(await ask(port, page, { host })).toBe(200);
    expect(await ask(port, page, { host: `localhost:${port}` })).toBe(200);
    expect(await ask(port, `${page}api/jobs`, { host, origin })).toBe(200);
    expect(await ask(port, socket, { host, origin, ...upgrade })).toBe(101);

    // A wrong token.
    for (const wrong of ['/', '/api/jobs', `/t/${token.slice(0, -1)}/`, `/t/${'x'.repeat(token.length)}/api/jobs`, `/t//api/jobs`, `/t/${token}`]) {
      expect(await ask(port, wrong, { host, origin }), wrong).toBe(403);
    }
    expect(await ask(port, '/t/wrong/ws?job=x', { host, origin, ...upgrade })).toBe(403);

    // A site that points its own name at this computer.
    for (const bad of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`]) {
      expect(await ask(port, page, { host: bad }), `host ${bad}`).toBe(403);
      expect(await ask(port, socket, { host: bad, origin: `http://${bad}`, ...upgrade }), `socket host ${bad}`).toBe(403);
    }

    // Node's client fills in a missing Host, so send these as plain bytes.
    const raw = (lines: string[]) => new Promise<string>((resolve) => {
      let text = '';
      const plain = net.connect(port, '127.0.0.1', () => plain.write(`${[`GET ${page} HTTP/1.1`, ...lines, 'Connection: close', '', ''].join('\r\n')}`));
      plain.on('data', (data) => { text += data; }).on('close', () => resolve(text.split('\r\n')[0]!));
    });
    expect(await raw([`Host: ${host}`])).toContain('200');
    for (const lines of [['Host: '], [], ['Host: evil.example', `X-Forwarded-Host: ${host}`]]) expect(await raw(lines), String(lines)).toMatch(/ 40[03] /);

    // Another page in the same browser. Without Origin, only reading is allowed.
    for (const bad of ['https://evil.example', 'null', `http://127.0.0.1:${port + 1}`, `https://${host}`]) {
      expect(await ask(port, `${page}api/jobs`, { host, origin: bad }), `origin ${bad}`).toBe(403);
      expect(await ask(port, `${page}api/jobs`, { host, origin: bad }, 'POST'), `post ${bad}`).toBe(403);
      expect(await ask(port, socket, { host, origin: bad, ...upgrade }), `socket ${bad}`).toBe(403);
    }
    expect(await ask(port, `${page}api/jobs`, { host }, 'POST')).toBe(403);
    expect(await ask(port, socket, { host, ...upgrade })).toBe(403);
  });

  it('only listens on this computer, and never shows the key', async () => {
    const { url, port } = await open();
    expect(url).toContain('http://127.0.0.1:');
    const page = await fetch(url);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    const setup = await (await fetch(`${url}api/setup`)).text();
    expect(setup).toContain('Nemotron');
    expect(setup).not.toContain('sk-or-secret');
    expect((await fetch(`${url}..%2f..%2fpackage.json`)).status).not.toBe(200);
    expect(port).toBeGreaterThan(0);
  });

  it('keeps a second server away from the same jobs', async () => {
    const { home } = await open();
    await expect(open({}, home)).rejects.toThrow('already running');
  });
});

describe('a job over HTTP', () => {
  it('goes from scouting to applied, and a reload at any point gives the same screen', async () => {
    const server = await open();
    const { repo, id, screen } = await begin(server);
    const before = snapshot(repo);
    const bids = await screen.state('haggling');
    expect(bids.bids.map((bid) => bid.model).sort()).toEqual([cheap, flint, nemotron].sort());
    expect(bids.brief?.testCommand).toBe('npm test');

    expect((await post(server, `jobs/${id}/take`, { counter: 1 })).status).toBe(409);
    await post(server, `jobs/${id}/offer`, { model: nemotron, amount: 110_000, locked: ['tests'] });
    const offered = await screen.until((view) => view.offers.at(-1)?.counter != null);
    expect(offered.offers[0]!.counter).toMatchObject({ kind: 'less', choice: { removed: [{ kind: 'docs' }] } });
    expect((await post(server, `jobs/${id}/take`, { counter: 1 })).status).toBe(200);
    // A second click on the same button does nothing.
    expect((await post(server, `jobs/${id}/take`, { counter: 1 })).status).toBe(409);

    // A reload in the middle: a new page gets everything, and one that was away gets the rest.
    const middle = await screen.until((view) => view.steps.length >= 4);
    const reloaded = follow(server, id);
    const cameBack = follow(server, id, middle);

    const review = await screen.state('review');
    expect(await reloaded.state('review')).toEqual(review);
    expect(await cameBack.state('review')).toEqual(review);
    expect(cameBack.all[0]!.seq).toBe(middle.seq + 1);
    expect(screen.all.map((event) => event.seq)).toEqual(screen.all.map((_, index) => index + 1));

    // The hold was on the screen while the model worked, and spent plus held never passed the limit.
    const meters = neverOver(screen.all);
    expect(review.receipt).toMatchObject({ testPrices: true, endedEarly: null, tests: { before: false, after: true, verdict: 'Tests pass' }, workCost: meters.at(-1)!.spent });
    expect(review.receipt!.notIncluded.length).toBe(1);
    expect(review.diff!.files.map((file) => file.path)).toEqual(['src/time.js', 'test/time.test.js']);
    // The diff grew while the agent worked.
    expect(screen.all.filter(({ event }) => event.type === 'diff').length).toBeGreaterThan(1);

    // Until Apply, the user's files and branch are untouched. Lowball's own branch is the only new thing.
    expect(gitIn(repo, 'status', '--porcelain')).toBe('');
    expect((await post(server, `jobs/${id}/apply`)).status).toBe(200);
    await screen.state('applied');
    expect(fs.readFileSync(path.join(repo, 'src/time.js'), 'utf8')).toContain('n * 60 * 1000');
    expect(gitIn(repo, 'status', '--porcelain').trim().split('\n').sort()).toEqual(['?? test/time.test.js', 'M src/time.js']);
    expect(gitIn(repo, 'branch', '--list').trim()).toBe('* main');
    gitIn(repo, 'checkout', '--quiet', '.');
    fs.rmSync(path.join(repo, 'test/time.test.js'));
    const after = snapshot(repo);
    for (const [file, was] of Object.entries(before)) if (!/^\.git(\/index)?$/.test(file) && !/lowball|worktrees/.test(file)) expect(after[file], file).toBe(was);
  });

  it('does not apply changes that no longer fit, or to another branch, and keeps the work', async () => {
    const server = await open();
    const { repo, id, screen } = await begin(server);
    await screen.state('haggling');
    await post(server, `jobs/${id}/take`, { model: flint });
    await screen.state('review');

    gitIn(repo, 'checkout', '--quiet', '-b', 'other');
    const wrong = await post(server, `jobs/${id}/apply`);
    expect([wrong.status, wrong.body.error]).toEqual([409, expect.stringContaining('This job started on main, and your repo is on other now.')]);
    gitIn(repo, 'checkout', '--quiet', 'main');

    fs.writeFileSync(path.join(repo, 'src/time.js'), 'export const mine = 1;\n');
    const clash = await post(server, `jobs/${id}/apply`);
    expect([clash.status, clash.body.error]).toEqual([409, expect.stringMatching(/^Nothing was applied, .*: src\/time\.js\. Put your own changes to them aside/)]);
    expect(fs.readFileSync(path.join(repo, 'src/time.js'), 'utf8')).toBe('export const mine = 1;\n');
    expect(fs.existsSync(path.join(repo, 'test/time.test.js'))).toBe(false);
    expect(screen.view().state).toBe('review');

    gitIn(repo, 'checkout', '--quiet', '.');
    expect((await post(server, `jobs/${id}/throw-away`)).status).toBe(200);
    await screen.state('cancelled');
    expect(gitIn(repo, 'branch', '--list', 'lowball/*')).toBe('');
  });

  it('says in plain words why a repo cannot be used', async () => {
    const server = await open();
    expect(await post(server, 'jobs', { repo: '/no/such/folder', job: 'x' })).toEqual({ status: 409, body: { error: 'There is no folder at /no/such/folder' } });
    expect((await post(server, 'jobs', { repo: tempDir(), job: 'x' })).body.error).toContain('is not a git repo');
    expect((await post(server, 'jobs', { repo: tempDir(), job: '' })).status).toBe(409);
  });
});

describe('pauses over HTTP', () => {
  it('one model can do everything, and no click takes a job over its cap', async () => {
    const replies = recording('paid-deepseek');
    let turn = 0;
    const fetch = (async (input: string | URL | Request) => String(input).endsWith('/models')
      ? Response.json({ data: modelList() })
      : Response.json(replies[Math.min(turn++, replies.length - 1)]!.body)) as typeof globalThis.fetch;
    const server = await open({}, tempDir(), { dev: false, connection: { apiKey: 'x', fetch }, onlyModel: 'deepseek/deepseek-v4.1-flash-1214', cap: 1_000 });
    const { id, screen } = await begin(server);
    const view = await screen.state('haggling');
    expect(view.bids.length).toBe(1);
    const refused = await post(server, `jobs/${id}/take`, { model: view.bids[0]!.model });
    expect([refused.status, refused.body.error]).toEqual([409, expect.stringMatching(/^With this, the job could cost \$0\.00\d+, and your cap is \$0\.001 for each job\.$/)]);
    expect(screen.view().state).toBe('haggling');
  });

  /** Paid models: only OpenRouter is fake. `hold` can keep a reply back. */
  const paidFetch = (hold: (turn: number) => Promise<void> = async () => {}) => {
    const replies = recording('paid-deepseek');
    const calls = { turn: 0 };
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: modelList() });
      const turn = calls.turn++;
      await Promise.race([hold(turn), new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))]);
      return Response.json(replies[Math.min(turn, replies.length - 1)]!.body);
    }) as typeof globalThis.fetch;
    return { calls, options: { dev: false, connection: { apiKey: 'x', fetch }, onlyModel: 'deepseek/deepseek-v4.1-flash-1214' } satisfies Partial<LowballOptions> };
  };

  it('a third paid job in 24 hours is refused, also after a restart and with many clicks at once', async () => {
    const { calls, options } = paidFetch(() => new Promise(() => {}));
    const home = tempDir();
    const server = await open({}, home, options);
    const repo = makeRepo(sampleFiles());
    // A folder that cannot be used does not count.
    await post(server, 'jobs', { repo: tempDir(), job: 'x' });
    const all = await Promise.all(Array.from({ length: 6 }, () => post(server, 'jobs', { repo, job: 'x' })));
    expect(all.filter(({ status }) => status === 200)).toHaveLength(2);
    const refused = all.filter(({ status }) => status === 409);
    expect(refused).toHaveLength(4);
    expect(refused[0]!.body.error).toMatch(/^You can start 2 paid jobs in 24 hours, and that is used up\. The next one can start on \d+ \w+ at \d\d:\d\d\./);
    const setup = async (target: Target) => (await (await fetch(`${target.url}api/setup`)).json()) as any;
    expect((await setup(server)).limits).toMatchObject({ jobs: 2, jobsLeft: 0, money: 500_000 });
    await server.close();

    const later = await open({}, home, options);
    expect((await post(later, 'jobs', { repo, job: 'x' })).status).toBe(409);
    expect((await setup(later)).limits.jobsLeft).toBe(0);
    expect(calls.turn).toBeLessThanOrEqual(2);
  });

  it('money spent on bids is remembered when the server stops in the middle of them', async () => {
    let arrived = () => {};
    const bidding = new Promise<void>((resolve) => { arrived = resolve; });
    // Two replies for the scout. The third call is the bid, and its answer never comes.
    const { options } = paidFetch(async (turn) => { if (turn >= 2) { arrived(); await new Promise(() => {}); } });
    const home = tempDir();
    const server = await open({}, home, options);
    const { id, screen } = await begin(server);
    const scouted = (await screen.state('bidding')).quoteCost;
    expect(scouted).toBeGreaterThan(0);
    await bidding;
    await server.close();

    const later = await open({}, home, options);
    const after = follow(later, id);
    await after.state('paused');
    await post(later, `jobs/${id}/choose`, { do: 'undo' });
    // The bid that nobody saw is counted at the most it can have cost.
    expect((await after.state('cancelled')).quoteCost).toBeGreaterThan(scouted + 300);
    const { limits } = (await (await fetch(`${later.url}api/setup`)).json()) as any;
    expect(limits.money - limits.moneyLeft).toBeGreaterThanOrEqual(after.view().quoteCost - 5);
  });

  it('no deal and no added money can go past the limit for 24 hours', async () => {
    const { options } = paidFetch();
    const home = tempDir();
    const limits = { jobs: 1, money: 9_000 };
    const server = await open({}, home, { ...options, limits });
    const { id, screen } = await begin(server);
    const view = await screen.state('haggling');
    const bid = view.bids[0]!;
    // Another job, in the command line, takes most of what is left.
    const other = new Wallet(home, limits);
    const hold = other.hold(limits.money - view.quoteCost - bid.limit + 1)!;
    const refused = await post(server, `jobs/${id}/take`, { model: bid.model });
    expect([refused.status, refused.body.error]).toEqual([409, expect.stringContaining('is left of your limit of $0.009 for 24 hours')]);
    expect(screen.view().state).toBe('haggling');
    other.settle(hold, 0);
    other.close();
    expect((await post(server, `jobs/${id}/take`, { model: bid.model })).status).toBe(200);
    await screen.state('review');
    neverOver(screen.all);
    const setup = (await (await fetch(`${server.url}api/setup`)).json()) as any;
    expect(limits.money - setup.limits.moneyLeft).toBe(view.quoteCost + screen.view().receipt!.workCost);
  });

  it('a job that reaches its limit pauses, and goes on with more money', async () => {
    const server = await open({ heavy: true });
    const { id, screen } = await begin(server);
    await screen.state('haggling');
    await post(server, `jobs/${id}/take`, { model: flint });
    const paused = await screen.state('paused');
    expect(paused.paused?.reason).toBe('limit');
    expect(paused.meter!.reserved).toBe(0);
    expect(paused.steps.some((step) => step.tool === 'edit_file' && step.ok)).toBe(true);

    expect((await post(server, `jobs/${id}/choose`, { do: 'again' })).body.error).toContain('Add money first');
    expect((await post(server, `jobs/${id}/choose`, { do: 'add', amount: 100_000 })).status).toBe(200);
    const review = await screen.state('review');
    expect(review.receipt!.limit).toBe(paused.meter!.limit + 100_000);
    expect(review.receipt!.workCost).toBeGreaterThan(paused.meter!.spent);
    expect(review.receipt!.endedEarly).toBeNull();
    expect(review.receipt!.reserveMisses).toBe(0);
    neverOver(screen.all);
  });

  it('Stop lets the call finish so its cost is known, and Stop now keeps the full hold', async () => {
    const server = await open({ delayMs: 400 });
    const { id, screen } = await begin(server);
    await screen.state('haggling');
    await post(server, `jobs/${id}/take`, { model: flint });
    const held = await screen.until((view) => (view.meter?.reserved ?? 0) > 0);
    await post(server, `jobs/${id}/stop`, { now: false });
    const soft = await screen.state('paused');
    expect(soft.paused?.reason).toBe('user');
    expect(soft.meter!.reserved).toBe(0);
    expect(soft.meter!.spent - held.meter!.spent).toBeLessThan(held.meter!.reserved / 2);

    await post(server, `jobs/${id}/choose`, { do: 'again' });
    const again = await screen.until((view) => view.state === 'running' && view.meter!.reserved > 0 && view.seq > soft.seq);
    await post(server, `jobs/${id}/stop`, { now: true });
    const hard = await screen.until((view) => view.state === 'paused' && view.seq > again.seq);
    expect(hard.meter!.spent).toBe(again.meter!.spent + again.meter!.reserved);
    neverOver(screen.all);

    await post(server, `jobs/${id}/choose`, { do: 'undo' });
    await screen.state('cancelled');
  });

  it('cancelling before a deal leaves no trace', async () => {
    const server = await open({ delayMs: 300 });
    const repo = makeRepo(sampleFiles());
    const before = snapshot(repo);
    const { id, screen } = await begin(server, repo);
    await screen.until((view) => view.scoutSteps.length > 0);
    await post(server, `jobs/${id}/stop`, { now: false });
    expect((await screen.state('cancelled')).why).toBe('You cancelled this job. Your repo is as it was.');
    expect(snapshot(repo)).toEqual(before);
  });
});

describe('a server that dies', () => {
  const script = path.join(import.meta.dirname, 'serve-recorded.ts');
  const startChild = (home: string, delay: number) =>
    new Promise<{ child: ChildProcess; url: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [script, '--home', home, '--port', '0', '--delay', String(delay)], { stdio: ['ignore', 'pipe', 'inherit'] });
      cleanups.push(() => child.kill('SIGKILL'));
      let out = '';
      child.stdout!.on('data', (data) => {
        out += data;
        const url = /http:\/\/\S+/.exec(out)?.[0];
        if (url) resolve({ child, url });
      });
      child.on('exit', () => reject(new Error(`The server stopped: ${out}`)));
    });

  it('comes back with a running job as paused, with the same amount spent, and can finish it', async () => {
    const home = tempDir();
    const first = await startChild(home, 150);
    const { id, screen } = await begin(first);
    await screen.state('haggling');
    await post(first, `jobs/${id}/take`, { model: nemotron });
    // In the middle of a call, so there is a hold that nobody will ever settle.
    await screen.until((view) => view.steps.length >= 4 && view.meter!.reserved > 0);
    first.child.kill('SIGKILL');
    await new Promise((resolve) => first.child.once('exit', resolve));
    await new Promise((resolve) => setTimeout(resolve, 200)); // Let the last events arrive.
    const before = screen.view();

    const second = await startChild(home, 0);
    const after = await follow(second, id).state('paused');
    expect(after.paused?.reason).toBe('restart');
    expect(after.meter!.spent).toBeGreaterThan(0);
    expect(after.meter).toEqual(before.meter);
    expect(after.bids).toEqual(before.bids);
    const left = await (await connectDocker()).listContainers({ all: true, filters: { label: [`lowball.job=${id}`] } });
    expect(left).toEqual([]);

    const back = follow(second, id, after);
    await post(second, `jobs/${id}/choose`, { do: 'again' });
    const review = await back.state('review');
    // The cost of the call that was cut off is not known, so its full hold counts.
    expect(review.receipt!.workCost).toBeGreaterThan(after.meter!.spent + after.meter!.reserved);
    expect(review.receipt!.workCost).toBeLessThanOrEqual(review.receipt!.limit);
    expect(review.receipt!.tests.verdict).toBe('Tests pass');
    await post(second, `jobs/${id}/throw-away`);
    await back.state('cancelled');
  });
});
