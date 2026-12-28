import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { answer, MAX_OFFERS, type Choice } from '@lowball/core/haggle.ts';
import { parseAmount, show, showExact, type Micros } from '@lowball/core/money.ts';
import { price, type Kind, type Quote } from '@lowball/core/pricing.ts';
import { collectBids, plannedBidCost, QUOTE_LIMIT, type BidResult } from './bids.ts';
import { loadCalibration } from './calibration.ts';
import {
  firstMessage, makeDeal, prepareJob, runDeal, undoJob,
  type Deal, type JobEvent, type JobResult, type Pause, type PauseChoice, type Prepared,
} from './jobs.ts';
import { lineUp, lineUpOne, openModel, type Connection, type Lineup, type Worker } from './models.ts';
import { freeRequests, recordTo } from './openrouter.ts';
import { loadPrices, type PriceBook } from './prices.ts';
import { makeReceipt, type Receipt } from './receipt.ts';
import { Sandbox } from './sandbox.ts';
import { scout, type Brief, type ScoutResult } from './scout.ts';
import { oneLine, printable } from './text.ts';
import { limitsFrom, Wallet } from './wallet.ts';
import { defaultHome, removeWorkspace } from './workspace.ts';

const USAGE = `Usage:
  npm run lowball -- run --repo <folder> --job "<what to do>" [options]
  npm run lowball -- undo <job id>

"run" scouts the repo, gets bids, lets you haggle, and then does the job.

Options:
  --test "<command>"      Runs before and after the job. Default: what the scout finds
  --install "<command>"   Runs once with a network, after you approve it. Default: what the scout finds
  --model <id>            One model does everything: it scouts, sends the only bid and does the work
  --cap <dollars>         The most the whole run may cost: scouting, bids and work together
  --limit <dollars>       Skip the bids and set the limit yourself, for example 0.05

LOWBALL_DEV=1 uses free models and test prices. Nothing is charged.
LOWBALL_JOBS_A_DAY=2 and LOWBALL_DAY_LIMIT=0.50 are the limits for paid jobs in 24 hours.`;

/** Under this many free requests, a job may not get to its end. */
const FEW_REQUESTS = 25;
/** Free models are often busy for longer than paid ones. */
const DEV_RETRY_DELAY = 5_000;
const KINDS: Kind[] = ['core', 'tests', 'docs', 'cleanup'];

/** Everything the command line needs from outside, so a test can play the user and the models. */
export type Io = {
  /** null when there is nobody to answer. */
  ask: (question: string) => Promise<string | null>;
  print: (text: string) => void;
  env: Record<string, string | undefined>;
  home?: string;
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
  retryDelayMs?: number;
};

type Screen = {
  /** Our own text. In dev mode, every line with a price says that it is a test price. */
  say: (text?: string) => void;
  /** Text from a model or a file. A "$5" in it is not one of our prices. */
  quote: (text: string) => void;
  yes: (question: string) => Promise<boolean>;
};

type Setup = { io: Io; screen: Screen; dev: boolean; book: PriceBook; lineup: Lineup; connection: Connection; retryDelayMs: number | undefined; /** --cap, or no end. */ cap: Micros };
type Values = { repo: string; job: string; test?: string | undefined; install?: string | undefined; model?: string | undefined; limit?: string | undefined; cap?: string | undefined };

export async function main(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      repo: { type: 'string' }, job: { type: 'string' }, test: { type: 'string' },
      install: { type: 'string' }, model: { type: 'string' }, limit: { type: 'string' }, cap: { type: 'string' },
    },
  });
  const [command, id] = positionals;
  if (command === 'undo' && id) {
    const ws = await undoJob(id, io.home);
    io.print(`Undone. The worktree and the branch ${ws.branch} are gone.`);
    return 0;
  }
  const { repo, job } = values;
  if (command !== 'run' || !repo || !job) {
    io.print(USAGE);
    return command ? 1 : 0;
  }
  const cap = values.cap === undefined ? Infinity : parseAmount(values.cap);
  if (!cap) throw new Error(`"${values.cap}" is not an amount. Try --cap 0.05`);
  const setup = await start(io, values.limit === undefined ? values.model : undefined, cap);
  try {
    return await (values.limit === undefined ? bidAndRun(setup, { ...values, repo, job }) : runWithLimit(setup, { ...values, repo, job }));
  } finally {
    setup.connection.wallet?.close();
  }
}

async function start(io: Io, only: string | undefined, cap: Micros): Promise<Setup> {
  const apiKey = io.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set. Put it in .env in the lowball folder.');
  const dev = io.env.LOWBALL_DEV === '1';
  const screen: Screen = {
    say: (text = '') => io.print(text.split('\n').map((line) => (dev && /\$\d/.test(line) ? `${line}  [test prices]` : line)).map(printable).join('\n')),
    quote: (text) => io.print(printable(text)),
    yes: async (question) => /^y(es)?$/i.test((await io.ask(`${question} [y/N] `))?.trim() ?? ''),
  };
  const { say } = screen;
  const fetch = io.env.LOWBALL_RECORD ? recordTo(io.env.LOWBALL_RECORD, io.fetch) : io.fetch;
  const limits = limitsFrom(io.env);

  const book = await loadPrices({ fresh: true, ...(io.home && { home: io.home }), ...(io.fetch && { fetch: io.fetch }) });
  if (book.old) say(`The price list could not be loaded, so prices are from ${book.savedAt.toISOString().slice(0, 10)}.`);
  if (only && dev) throw new Error('--model without --limit is for paid models. In dev mode, the models come from models.json.');
  const lineup = only ? lineUpOne(book, only) : lineUp(book, dev);
  for (const why of lineup.missing) say(`Not bidding: ${why}.`);

  // Opened last, because everything above can still fail. Free models spend nothing, so they need no guard.
  const connection: Connection = { apiKey, fetch, wallet: dev ? undefined : new Wallet(io.home ?? defaultHome(), limits) };
  const names = [...new Set([lineup.scout, ...lineup.bidders].map((worker) => worker.model))];
  say(`Code from this repo goes to these models through OpenRouter: ${names.join(', ')}.`);
  if (dev) {
    say('Dev mode: free models do the work, and nothing is charged. All prices are test prices: what the paid models would cost.');
    say('We do not know if free providers keep or train on what you send. Use this only on code that could be public.');
    const free = await freeRequests(connection);
    say(free ? `Free requests left today: ${free.remaining} of ${free.limit}.` : 'OpenRouter did not say how many free requests are left today.');
    if (free && free.remaining < FEW_REQUESTS) say(`Warning: that is under ${FEW_REQUESTS}, so this job may pause before it is done. The count starts again at 00:00 UTC.`);
  }
  return { io, screen, dev, book, lineup, connection, cap, retryDelayMs: io.retryDelayMs ?? (dev ? DEV_RETRY_DELAY : undefined) };
}

/** Counts the job, and makes its copy of the repo. A job that cannot begin does not count. */
async function begin({ io, screen, connection }: Setup, repo: string): Promise<Prepared> {
  const takeBack = connection.wallet?.startJob();
  try {
    return await prepareJob(repo, { home: io.home, note: (text) => screen.say(`  ${text}`) });
  } catch (error) {
    takeBack?.();
    throw error;
  }
}

// ---------------------------------------------------------------- without bids

async function runWithLimit(setup: Setup, values: Values): Promise<number> {
  const { io, screen, dev, book, lineup } = setup;
  const limit = parseAmount(values.limit ?? '');
  if (!limit) throw new Error(`"${values.limit}" is not an amount. Try --limit 0.05`);
  const known = values.model === undefined
    ? lineup.bidders[Math.min(1, lineup.bidders.length - 1)]
    : lineup.bidders.find((bidder) => bidder.model === values.model || bidder.standsFor === values.model);
  const prices = known || dev ? null : book.pricesOf(values.model!);
  const worker: Worker | null = known ?? (prices && { model: values.model!, standsFor: values.model!, name: values.model!, prices, free: false });
  if (!worker) throw new Error(`${values.model} cannot do this: ${dev ? 'in dev mode, only the models in models.json can work' : 'it has no price or cannot use tools'}.`);

  if (limit > setup.cap) throw new Error(`--limit ${showExact(limit)} is more than --cap ${showExact(setup.cap)}.`);
  const broke = setup.connection.wallet?.cannotPay(limit);
  if (broke) throw new Error(broke);

  const prepared = await begin(setup, values.repo);
  const deal: Deal = {
    model: worker.model, name: worker.name, items: [{ id: 'job', title: oneLine(values.job, 200) }], notIncluded: [],
    limit, quote: null, prices: worker.prices, task: values.job,
  };
  return work(setup, prepared, deal, worker, { test: values.test ?? null, install: values.install ?? null }, 0);
}

// ---------------------------------------------------------------- scout, bids and haggling

async function bidAndRun(setup: Setup, values: Values): Promise<number> {
  const { io, screen, lineup } = setup;
  const { say } = screen;
  const prepared = await begin(setup, values.repo);
  let agreed: Awaited<ReturnType<typeof agree>>;
  try {
    agreed = await agree(setup, prepared, values);
  } catch (error) {
    await removeWorkspace(prepared.ws);
    throw error;
  }
  const { deal, commands, spent } = agreed;
  if (!deal) {
    await removeWorkspace(prepared.ws);
    say(`No deal. Your repo is as it was. Scouting and bids cost ${show(spent)}.`);
    return 0;
  }
  const worker = lineup.bidders.find((bidder) => bidder.model === deal.model)!;
  return work(setup, prepared, deal, worker, commands, spent);
}

async function agree(setup: Setup, prepared: Prepared, values: Values) {
  const { io, screen, lineup, connection, retryDelayMs, cap } = setup;
  const { say } = screen;
  const { ws } = prepared;
  const quoteLimit = Math.min(QUOTE_LIMIT, cap);
  // Frozen here, so a quote cannot move while the user haggles.
  const calibrationFor = await loadCalibration(io.home);

  say('\nScouting the repo...');
  let brief: Brief;
  let task: string;
  let fileBytes: number;
  let spent: Micros = 0;
  const sandbox = await Sandbox.start(prepared.docker, prepared.image, ws);
  try {
    const found = await scoutUntilDone(setup, prepared, sandbox, values.job, quoteLimit);
    ({ spent } = found);
    brief = { ...found.brief, testCommand: values.test ?? found.brief.testCommand, installCommand: values.install ?? found.brief.installCommand };
    ({ text: task, fileBytes } = await firstMessage(values.job, brief, { ws, sandbox, items: [], signal: io.signal }));
  } finally {
    await sandbox.remove();
  }
  const commands = { test: brief.testCommand, install: brief.installCommand };
  screen.quote(`  ${brief.summary}\n  Stack: ${brief.stack}\n  Tests: ${brief.testCommand ?? 'none found'}\n  Install: ${brief.installCommand ?? 'nothing to install'}\n  Likely files: ${brief.likelyFiles.join(', ') || 'none named'}`);
  for (const risk of brief.risks) screen.quote(`  Risk: ${risk}`);

  say('\nAsking for bids...');
  const result = await collectBids({
    job: values.job, brief, task, fileBytes, testCommand: brief.testCommand, bidders: lineup.bidders, calibrationFor, connection,
    limit: quoteLimit - spent, retryDelayMs, signal: io.signal,
    onEvent: (bidder, event) => { if (event.type === 'waiting') say(`  ${bidder.name}: ${waiting(event)}`); },
  });
  spent += result.spent;
  for (const { name, why } of result.failed) say(`  No bid from ${name}: ${why}`);
  if (result.bids.length === 0) return { deal: null, commands, spent };

  const choice = await haggle(io, screen, result.bids, spent, roomFor(setup, spent));
  if (!choice) return { deal: null, commands, spent };
  return { deal: makeDeal(choice, result.bids, task), commands, spent };
}

async function scoutUntilDone(setup: Setup, { ws }: Prepared, sandbox: Sandbox, job: string, quoteLimit: Micros): Promise<{ brief: Brief; spent: Micros }> {
  const { io, screen: { say, yes }, lineup, connection, retryDelayMs } = setup;
  // The scout may use what is left of the 5 cents after one bid from each bidder.
  const budget = quoteLimit - plannedBidCost(lineup.bidders);
  let spent: Micros = 0;
  let resume: ScoutResult['result'] | undefined;
  while (true) {
    const found = await scout({
      job, ws, sandbox, worker: lineup.scout, connection, limit: budget - spent, retryDelayMs, resume, signal: io.signal,
      onEvent: (event) => {
        if (event.type === 'step') say(`  ${event.summary}`);
        if (event.type === 'waiting') say(`  ${waiting(event)}`);
      },
    });
    spent += found.spent;
    const { end } = found.result;
    if (end.status === 'finished') return { brief: end.report, spent };
    if (end.status !== 'paused' || end.reason !== 'busy') {
      const why = end.status === 'failed' ? end.error : end.status === 'stopped' && end.reason === 'cancelled' ? 'You stopped it.' : 'It did not send a brief that we can use.';
      throw new Error(`Scouting did not work. ${why} Your repo is as it was.`);
    }
    say(`  ${end.why}`);
    if (!(await yes('Try the scout again?'))) throw new Error('Scouting stopped, because the model cannot work right now. Your repo is as it was.');
    resume = found.result;
  }
}

/** Says why an amount that is not spent yet is too much, or null if it is fine. */
type TooMuch = (ahead: Micros) => string | null;
/** A deal, and money that is added to one, must fit in --cap and in the limit for 24 hours. */
const roomFor = ({ cap, connection }: Setup, spent: Micros): TooMuch => (ahead) =>
  ahead > cap - spent
    ? `That can cost up to ${showExact(ahead)}, and only ${showExact(Math.max(0, cap - spent))} of your cap is left. Take less.`
    : connection.wallet?.cannotPay(ahead) ?? null;

const HELP = `  take <bid>            Take a whole bid, for example "take 2"
  take                  Take the last counter-offer
  offer <bid> <amount>  Offer less, for example "offer 2 0.05"
  lock <kind>           Never give up tests, docs or cleanup. "unlock <kind>" undoes it
  bids                  Show the bids again
  quit                  No deal`;

/** The user talks, and code answers. No model is called here, so haggling is instant and free. */
export async function haggle(io: Pick<Io, 'ask'>, { say }: Pick<Screen, 'say'>, bids: BidResult['bids'], spent: Micros, tooMuch: TooMuch = () => null): Promise<Choice | null> {
  const locked = new Set<Kind>();
  let counter: Choice | null = null;
  let offers = 0;
  const showBids = () => {
    bids.forEach((bid, index) => {
      const quote = price(bid.items, bid, bid.calibration);
      say(`\n${index + 1}  ${bid.name}, risk ${bid.risk}`);
      say(`   Limit ${showExact(quote.limit)}. Likely cost ${range(quote)}.`);
      for (const item of bid.items) say(`   ${(item.kind + (locked.has(item.kind) ? ' (locked)' : '')).padEnd(18)}${item.title}`);
    });
    say(`\nThe limit is the most you can pay for the work. Scouting and bids cost ${showExact(spent)} on top.\n${HELP}`);
  };
  const fits = (choice: Choice) => {
    const why = tooMuch(choice.quote.limit);
    if (why) say(why);
    return why === null;
  };
  showBids();

  while (true) {
    const left = MAX_OFFERS - offers;
    const typed = await io.ask(`\nYour move (${left} ${left === 1 ? 'offer' : 'offers'} left): `);
    if (typed === null) return null;
    const [word = '', ...rest] = typed.trim().toLowerCase().split(/\s+/);
    const bid = bids[Number(rest[0]) - 1];

    if (word === 'quit' || word === 'q') return null;
    else if (word === 'bids') showBids();
    else if (word === 'take' && rest.length === 0) {
      if (counter && fits(counter)) return counter;
      if (!counter) say('There is no counter-offer yet. Take a bid by its number, or make an offer first.');
    } else if (word === 'take' && bid) {
      const whole = { model: bid.model, name: bid.name, items: bid.items, removed: [], quote: price(bid.items, bid, bid.calibration) };
      if (fits(whole)) return whole;
    } else if (word === 'lock' || word === 'unlock') {
      const kind = KINDS.find((entry) => entry === rest[0]);
      if (!kind || kind === 'core') say(kind ? 'The core item always stays, so it needs no lock.' : 'You can lock tests, docs or cleanup.');
      else {
        locked[word === 'lock' ? 'add' : 'delete'](kind);
        say(locked.size > 0 ? `Locked: ${[...locked].join(', ')}.` : 'Nothing is locked.');
      }
    } else if (word === 'offer' && bid) {
      const offer = parseAmount(rest.slice(1).join(' '));
      if (!offer) say('Type an amount in dollars with a point and no commas, for example "offer 2 0.05".');
      else if (offers >= MAX_OFFERS) say(`You have made your ${MAX_OFFERS} offers. Take a bid or the last counter-offer, or quit.`);
      else {
        offers++;
        const reply = answer(offer, bids, [...locked], bid.model);
        say(`${bid.name}: "${reply.line}"`);
        // An offer that nobody can take does not cancel an earlier counter-offer.
        if (reply.choice) {
          counter = reply.choice;
          say(`Type "take" to accept: ${counter.name}, limit ${showExact(counter.quote.limit)}.`);
        }
      }
    } else say(HELP);
  }
}

// ---------------------------------------------------------------- the work

async function work(setup: Setup, prepared: Prepared, deal: Deal, worker: Worker, commands: { test: string | null; install: string | null }, quoteCost: Micros): Promise<number> {
  const { io, screen, dev, connection, retryDelayMs } = setup;
  const { say, quote, yes } = screen;
  say(`\nDeal: ${deal.name}, limit $${dollars(deal.limit)}.`);
  for (const item of deal.items) quote(`  ${item.id}: ${item.title}`);
  if (deal.notIncluded.length > 0) quote(`  Not included: ${deal.notIncluded.join('; ')}`);

  let install = commands.install;
  if (install && !(await yes(`Run this with network access? ${printable(install)}`))) {
    say('  Not installed. Tests may fail because of that.');
    install = null;
  }

  let undo = false;
  const result = await runDeal(prepared, deal, {
    testCommand: commands.test,
    installCommand: install,
    confirmInstall: async () => true, // Asked just above, with the exact command.
    open: openModel(worker, connection),
    home: io.home,
    signal: io.signal,
    retryDelayMs,
    onEvent: (event) => printEvent(screen, event),
    onPause: async (pause) => {
      const choice = await askAfterPause(io, screen, pause, roomFor(setup, quoteCost + pause.spent));
      undo = choice === 'undo';
      return choice === 'undo' ? { do: 'stop' } : choice;
    },
  });
  if (undo) {
    await undoJob(result.ws.id, io.home);
    say(`Undone. Your repo is as it was. The work cost ${show(result.spent)}.`);
    return 0;
  }
  report(screen, result, makeReceipt(deal, result, quoteCost, dev));
  if (await yes('Undo everything?')) {
    await undoJob(result.ws.id, io.home);
    say('Undone.');
  } else {
    say(`\nThe work is in ${result.ws.work}\nTo undo it: npm run lowball -- undo ${result.ws.id}`);
  }
  return 0;
}

async function askAfterPause(io: Io, { say }: Screen, pause: Pause, tooMuch: TooMuch): Promise<Exclude<PauseChoice, { do: 'leave' }> | 'undo'> {
  say(`\nPaused. Spent $${dollars(pause.spent)} of $${dollars(pause.limit)}.`);
  if (pause.reason === 'limit') say('The next call could cross the limit, so nothing more was sent.');
  if (pause.reason === 'busy') say(pause.why ?? 'The provider is busy.');
  if (pause.reason === 'repeat') say('The agent keeps doing the same thing.');
  const [first, more] = pause.reason === 'limit' ? ['Add money', 'add <amount>'] : ['Try again', 'again'];
  while (true) {
    const typed = await io.ask(`${first}, keep the work so far, or undo everything? [${more} / keep / undo] `);
    const [word, ...rest] = (typed ?? 'keep').trim().toLowerCase().split(/\s+/);
    if (word === 'keep') return { do: 'stop' };
    if (word === 'undo') return 'undo';
    if (word === 'again' && pause.reason !== 'limit') return { do: 'again' };
    const amount = parseAmount(rest.join(' '));
    if (word === 'add' && amount) {
      const why = tooMuch(pause.limit - pause.spent + amount);
      if (!why) return { do: 'add', amount };
      say(why);
      continue;
    }
    say(`Type "${pause.reason === 'limit' ? 'add 0.05' : 'again'}", "keep" or "undo".`);
  }
}

// ---------------------------------------------------------------- printing

const waiting = ({ seconds, attempt, why }: { seconds: number; attempt: number; why: string }) =>
  `${why} Trying again in ${seconds} s. That was try ${attempt} of 3.`;

function printEvent({ say, quote }: Screen, event: JobEvent): void {
  switch (event.type) {
    case 'note':
      return say(`  ${event.text}`);
    case 'baseline':
      return say(event.result ? `  Tests before: ${event.result.passed ? 'pass' : 'fail'}` : '  No test command');
    case 'step':
      return quote(`${String(event.n).padStart(3)}  ${event.summary}`);
    case 'tool_result':
      return event.ok ? undefined : quote(`     refused: ${event.preview.split('\n')[0]}`);
    case 'usage': {
      const { inputTokens, cachedTokens, outputTokens } = event.usage;
      return say(`     ${inputTokens} tokens in (${cachedTokens} cached), ${outputTokens} out`);
    }
    case 'diff':
      return;
    case 'meter':
      // While a call is under way there is nothing new to say yet.
      return event.reserved > 0 ? undefined : say(`     meter: $${dollars(event.spent)} of $${dollars(event.limit)}`);
    case 'wrap_up':
      return say(`     Told the agent to wrap up: money for about ${event.calls} more ${event.calls === 1 ? 'reply' : 'replies'}`);
    case 'compacted':
      return say(`     Shortened old results, about ${event.saved} tokens saved`);
    case 'waiting':
      return say(`     ${waiting(event)}`);
  }
}

/** The meter moves by less than a cent at a time, so it shows more digits than a price does. */
const dollars = (amount: Micros) => (amount / 1_000_000).toFixed(4);

function range({ low, high }: Quote): string {
  const [from, to] = [show(low), show(high)];
  return from === to ? to : `${from} to ${to}`;
}

const STATUS = { done: 'done', partial: 'partly done', not_done: 'not done', not_reported: 'not reported' };

function report({ say, quote }: Screen, { end, patch, files, steps }: JobResult, receipt: Receipt): void {
  quote(`\n${patch || 'No files changed.'}`);
  if (end.status === 'finished') quote(end.report.summary);
  else say(`Ended early: ${end.status === 'failed' ? end.error : end.status === 'paused' && end.reason === 'busy' ? end.why : end.reason}`);

  const tests = (passed: boolean | null) => (passed === null ? 'not run' : passed ? 'pass' : 'fail');
  say(`\nRECEIPT${receipt.testPrices ? ' (test prices: free models did this, and nothing was charged)' : ''}`);
  for (const { title, status, note } of receipt.items) quote(`  [${STATUS[status]}] ${title}${note ? `: ${note}` : ''}`);
  for (const title of receipt.notIncluded) quote(`  [not included] ${title}`);
  say(`  Tests: ${tests(receipt.tests.before)} before, ${tests(receipt.tests.after)} after. ${receipt.tests.verdict}.`);
  say(`  Tools used: ${Object.entries(receipt.tools).map(([name, count]) => `${name} ${count}`).join(', ') || 'none'}`);
  say(`  ${files.length} ${files.length === 1 ? 'file' : 'files'} changed in ${steps} steps`);
  say(`  Scouting and bids  $${dollars(receipt.quoteCost)}`);
  say(`  Work               $${dollars(receipt.workCost)}${receipt.likely ? ` (likely was ${range(receipt.likely)})` : ''}`);
  say(`  Total              $${dollars(receipt.total)}`);
  say(`  Left of the limit  $${dollars(receipt.left)} of $${dollars(receipt.limit)}`);
  if (receipt.reserveMisses > 0) say(`  reserve_miss: ${receipt.reserveMisses} calls cost more than the meter held back`);
}

// ---------------------------------------------------------------- the real terminal

/**
 * Reads whole lines, also when they are piped in, and answers null when there are no more.
 * Ctrl+C at a question counts as no answer, so the job can still clean up after itself.
 */
function terminal(signal: AbortSignal): { ask: Io['ask']; close: () => void } {
  const reader = createInterface({ input: process.stdin });
  const lines: string[] = [];
  let ended = false;
  let wake: (() => void) | null = null;
  reader.on('line', (line) => { lines.push(line); wake?.(); });
  const end = () => { ended = true; wake?.(); };
  reader.on('close', end);
  signal.addEventListener('abort', end);
  return {
    async ask(question) {
      process.stdout.write(question);
      if (lines.length === 0 && !ended) await new Promise<void>((resolve) => { wake = resolve; });
      wake = null;
      const line = lines.shift() ?? null;
      // A terminal shows what the user types. A pipe does not, so show it here.
      if (!process.stdin.isTTY) process.stdout.write(`${line ?? ''}\n`);
      return line;
    },
    close: () => reader.close(),
  };
}

if (import.meta.main) {
  // The first Ctrl+C stops the agent and still shows the work. The second one quits.
  const cancel = new AbortController();
  process.once('SIGINT', () => {
    console.log('\nStopping. Press Ctrl+C again to quit now.');
    cancel.abort();
  });
  const { ask, close } = terminal(cancel.signal);
  try {
    process.exitCode = await main(process.argv.slice(2), { ask, print: (text) => console.log(text), env: process.env, signal: cancel.signal });
  } catch (error) {
    console.error(printable(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  } finally {
    close();
  }
}
