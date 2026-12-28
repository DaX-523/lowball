import type Docker from 'dockerode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Micros } from '@lowball/core/money.ts';
import type { Choice, PricedBid } from '@lowball/core/haggle.ts';
import { plannedReply, type ModelPrices, type Quote } from '@lowball/core/pricing.ts';
import type { ModelMessage } from 'ai';
import { anyOf } from './agent/call.ts';
import { runLoop, type LoopEnd, type LoopEvent, type LoopResult, type PauseReason } from './agent/loop.ts';
import { buildInstructions, buildTask } from './agent/prompt.ts';
import { runTool, toolsFor, type Item, type ToolContext } from './agent/tools.ts';
import { saveRatio } from './calibration.ts';
import { DealMeter, fixedBytes, recordOf, type CallRecord, type ReserveMiss, type SavedMeter } from './meter.ts';
import type { OpenModel } from './models.ts';
import { connectDocker, ensureImage, removeContainers, Sandbox, SandboxError, type CommandResult } from './sandbox.ts';
import type { Brief } from './scout.ts';
import {
  createWorkspace,
  diffWorkspace,
  loadWorkspace,
  removeWorkspace,
  type Change,
  type RepoInfo,
  type Workspace,
} from './workspace.ts';

const INSTALL_TIMEOUT = 10 * 60_000;
/** The likely files go into the first message, up to this many bytes for one and for all of them. */
const FILE_BYTES = 6_000;
const FILES_BYTES = 16_000;

/** What was agreed. It never changes, except when the user adds money. */
export type Deal = {
  model: string;
  name: string;
  items: Item[];
  /** Titles of the items that were haggled away. The agent must not do these. */
  notIncluded: string[];
  limit: Micros;
  /** null when the user set the limit directly, without bids. */
  quote: Quote | null;
  prices: ModelPrices;
  replyTokens?: number;
  /** The agent's first message. */
  task: string;
};

/** What the user took: a whole bid, or the answer to an offer. `task` is the agent's first message. */
export function makeDeal(choice: Choice, bids: PricedBid[], task: string): Deal {
  const { model, name, items, removed, quote } = choice;
  const bid = bids.find((entry) => entry.model === model)!;
  return {
    model, name, items, notIncluded: removed.map((item) => item.title),
    limit: quote.limit, quote, prices: bid.prices, replyTokens: plannedReply(items), task,
  };
}

export type JobEvent =
  | LoopEvent
  | { type: 'note'; text: string }
  | { type: 'baseline'; result: TestRun }
  | { type: 'meter'; spent: Micros; reserved: Micros; limit: Micros }
  /** Everything that has changed so far. Only with `watchDiff`. */
  | { type: 'diff'; patch: string; files: Change[] };

export type TestRun = { passed: boolean; result: CommandResult } | null;

export type Pause = { reason: PauseReason; why?: string; stuck?: true; short?: Micros; spent: Micros; limit: Micros };
/** `leave` ends `runDeal` without a result. The job can be carried on later, from its saved progress. */
export type PauseChoice = { do: 'add'; amount: Micros } | { do: 'again' } | { do: 'stop' } | { do: 'leave' };

/** All that is needed to carry on with a job in a new container, or after a restart. */
export type Progress = {
  messages: ModelMessage[];
  steps: number;
  before: TestRun;
  tools: Record<string, number>;
  /** Jobs from before this was saved do not have it. */
  calls?: CallRecord[];
  meter: SavedMeter;
  end: LoopEnd;
};

/** A job with its own copy of the repo, but no deal yet. */
export type Prepared = { docker: Docker; image: string; ws: Workspace; info?: RepoInfo };

export type DealOptions = {
  testCommand: string | null;
  installCommand?: string | null;
  /** Must return true before anything is installed. This is the only step with a network. */
  confirmInstall?: (command: string) => Promise<boolean>;
  open: OpenModel;
  home?: string | undefined;
  /** Ends everything at once. */
  signal?: AbortSignal | undefined;
  /** Stops commands at once, but lets a model call finish. Then the job is paused. */
  pause?: AbortSignal | undefined;
  resume?: { progress: Progress; choice: PauseChoice } | undefined;
  onProgress?: (progress: Progress) => void;
  watchDiff?: boolean;
  retryDelayMs?: number | undefined;
  onEvent?: (event: JobEvent) => void;
  /** Asked at every pause. Without it, a paused job stops and keeps the work so far. */
  onPause?: (pause: Pause) => Promise<PauseChoice>;
};

export type JobResult = {
  ws: Workspace;
  end: LoopEnd;
  steps: number;
  before: TestRun;
  after: TestRun;
  verdict: string;
  patch: string;
  files: Change[];
  spent: Micros;
  /** With any money that the user added. */
  limit: Micros;
  misses: readonly ReserveMiss[];
  /** How often the agent called each tool. */
  tools: Record<string, number>;
  /** The size and the cost of every model call. */
  calls: CallRecord[];
};

/** Checks Docker before touching the repo, so a missing Docker leaves nothing behind. */
export async function prepareJob(repo: string, options: { home?: string | undefined; note?: (text: string) => void } = {}): Promise<Prepared> {
  const { home, note = () => {} } = options;
  const docker = await connectDocker();
  const image = await ensureImage(docker, () => note('Building the sandbox image. This happens once.'));
  const { ws, info } = await createWorkspace(repo, home);
  note(`Job ${ws.id} works in its own copy, on branch ${ws.branch}`);
  if (info.dirty) note('This repo has uncommitted changes. The job starts from the last commit, without them.');
  if (ws.hidden.length > 0) note(`Hidden from the models: ${ws.hidden.join(', ')}`);
  return { docker, image, ws, info };
}

/** The same job again, after a pause or a restart. Anything an older container was doing is stopped. */
export async function reopenJob(id: string, home?: string): Promise<Prepared> {
  const ws = await loadWorkspace(id, home);
  const docker = await connectDocker();
  await removeContainers(docker, id);
  return { docker, image: await ensureImage(docker), ws };
}

/** A file that the scout named, how big it is, and how much of it the agent sees at the start. */
export type LikelyFile = { path: string; bytes: number; shown: number };

/** The first message for the agent: the job, the brief and the start of each likely file. */
export async function firstMessage(job: string, brief: Brief, ctx: ToolContext): Promise<{ text: string; files: LikelyFile[]; fileBytes: number }> {
  const files: Array<{ path: string; text: string }> = [];
  const sizes: LikelyFile[] = [];
  let left = FILES_BYTES;
  let full = false;
  for (const file of brief.likelyFiles) {
    const { ok, output } = await runTool(ctx, 'read_file', { path: file });
    if (!ok) continue;
    const text: string = full ? '' : cutLines(output, Math.min(FILE_BYTES, left));
    sizes.push({ path: file, bytes: (await fs.stat(path.join(ctx.ws.work, file))).size, shown: Buffer.byteLength(text) });
    full ||= !text;
    if (full) continue;
    files.push({ path: file, text });
    left -= Buffer.byteLength(text);
  }
  return { text: buildTask(job, brief, files), files: sizes, fileBytes: sizes.reduce((sum, { bytes }) => sum + bytes, 0) };
}

/** Whole lines only, with a note that says how to read the rest. */
function cutLines(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  const kept = Buffer.from(text).subarray(0, Math.max(0, maxBytes - 80)).toString('utf8');
  const lines = kept.slice(0, kept.lastIndexOf('\n') + 1);
  const last = /(\d+)\t[^\n]*\n$/.exec(lines)?.[1];
  return last ? `${lines}[Cut here. Use read_file with start ${Number(last) + 1} for the rest.]` : '';
}

/** The whole job in one go, as the command line does it. Every pause is answered on the spot. */
export async function runDeal(
  prepared: Prepared,
  deal: Deal,
  options: Omit<DealOptions, 'onPause'> & { onPause?: (pause: Pause) => Promise<Exclude<PauseChoice, { do: 'leave' }>> },
): Promise<JobResult> {
  const save = (limit: Micros) =>
    fs.writeFile(path.join(prepared.ws.jobDir, 'deal.json'), `${JSON.stringify({ ...deal, limit, agreedLimit: deal.limit }, null, 2)}\n`);
  await save(deal.limit);
  const result = (await workOnDeal(prepared, deal, options))!; // Only `leave` gives null, and that cannot be chosen here.
  if (result.limit !== deal.limit) await save(result.limit);
  return result;
}

/**
 * Does the agreed work. The model may change files, but only our own code decides if the tests pass.
 * null means that the job was left at a pause. `resume` carries it on later, in a new container.
 */
export async function workOnDeal({ docker, image, ws }: Prepared, deal: Deal, options: DealOptions): Promise<JobResult | null> {
  const { testCommand, installCommand, signal, pause, resume, retryDelayMs, onEvent = () => {}, onPause = async () => ({ do: 'stop' }) } = options;
  const note = (text: string) => onEvent({ type: 'note', text });
  const { items } = deal;

  let sandbox: Sandbox | null = null;
  let agentStarted = resume !== undefined;
  try {
    if (installCommand) {
      if (!(await options.confirmInstall?.(installCommand))) throw new Error('Install was not approved, so the job did not start.');
      const { exitCode, output } = await installPackages({ docker, image, ws }, installCommand, signal);
      if (exitCode !== 0) throw new Error(`Install failed:\n${output}`);
    }
    sandbox = await Sandbox.start(docker, image, ws);
    const box = sandbox;
    const test = async (): Promise<TestRun> => {
      if (!testCommand) return null;
      const result = await box.run(testCommand, { signal });
      return { passed: result.exitCode === 0, result };
    };

    const before = resume ? resume.progress.before : await test();
    if (!resume) onEvent({ type: 'baseline', result: before });

    const instructions = buildInstructions({ items, notIncluded: deal.notIncluded, testCommand });
    const tools = toolsFor(items);
    const meter = new DealMeter({
      limit: deal.limit,
      prices: deal.prices,
      fixedBytes: await fixedBytes(instructions, tools),
      testPrices: options.open.free,
      wallet: options.open.wallet,
      ...(deal.replyTokens !== undefined && { replyTokens: deal.replyTokens }),
    }, resume?.progress.meter);
    // Also before each call goes out, so the hold is on the screen and saved while the model works.
    meter.onChange = () => onEvent({ type: 'meter', spent: meter.spent, reserved: meter.reserved, limit: meter.limit });
    const used: Record<string, number> = { ...resume?.progress.tools };
    const calls: CallRecord[] = [...(resume?.progress.calls ?? [])];
    const listen = (event: LoopEvent) => {
      if (event.type === 'usage') calls.push(recordOf(event.usage, event.bytes));
      if (event.type === 'step' && event.tool) used[event.tool] = (used[event.tool] ?? 0) + 1;
      onEvent(event);
    };
    const save = (end: LoopEnd, { messages, steps }: Pick<LoopResult, 'messages' | 'steps'>) =>
      options.onProgress?.({ messages, steps, before, tools: used, calls: [...calls], meter: meter.save(), end });
    let shown = '';
    const showDiff = async () => {
      const diff = await diffWorkspace(ws);
      if (diff.patch !== shown) onEvent({ type: 'diff', ...diff });
      shown = diff.patch;
    };

    agentStarted = true;
    const work = (from?: LoopResult) =>
      runLoop({
        ...options.open,
        instructions,
        task: deal.task,
        tools,
        runTool: async (name, input) => {
          const outcome = await runTool({ ws, sandbox: box, items, signal: anyOf(signal, pause) }, name, input);
          // No agent process is alive here, so nothing changes while we look.
          if (options.watchDiff && CHANGES_FILES.has(name)) await showDiff();
          return outcome;
        },
        meter,
        onEvent: listen,
        // If the server dies during the next step, this is what the job carries on from.
        onProgress: (progress) => save({ status: 'paused', reason: 'restart' }, progress),
        signal,
        pause,
        ...(retryDelayMs !== undefined && { retryDelayMs }),
        resume: from,
      });
    let result: LoopResult = resume?.progress ?? (await work());
    let answer = resume?.choice;
    while (result.end.status === 'paused') {
      const { end, messages } = result;
      if (!answer) save(end, result);
      const choice = answer ?? (await onPause({ ...end, spent: meter.spent, limit: meter.limit }));
      answer = undefined;
      if (choice.do === 'leave') return null;
      if (choice.do === 'stop') break;
      if (choice.do === 'add') meter.addMoney(choice.amount);
      const carryOn = CARRY_ON[end.reason];
      if (carryOn) messages.push({ role: 'user', content: carryOn });
      result = await work(result);
    }
    const { end, steps } = result;

    // The agent saying "tests pass" proves nothing, so we run them ourselves.
    // If the sandbox itself broke, the work is still worth showing, as "Not verified".
    const after = signal?.aborted
      ? null
      : await test().catch((error: unknown) => {
          if (error instanceof SandboxError) return null;
          throw error;
        });
    const { patch, files } = await diffWorkspace(ws);
    // Only a finished job says something about quotes. One that stopped early did less than was planned.
    if (end.status === 'finished' && deal.quote) await saveRatio(deal.model, meter.spent, deal.quote.plan, options.home);
    return {
      ws, end, steps, before, after, verdict: judge(before, after), patch, files,
      spent: meter.spent, limit: meter.limit, misses: meter.misses, tools: used, calls,
    };
  } catch (error) {
    // Before the agent starts there is nothing to lose. After that, the work has been paid for.
    if (agentStarted) {
      note(`The work so far is kept in ${ws.work}. To remove it, undo job ${ws.id}.`);
    } else {
      await sandbox?.remove().catch(() => {});
      sandbox = null;
      await removeWorkspace(ws);
    }
    throw error;
  } finally {
    await sandbox?.remove().catch(() => note(`Could not remove the container lowball-${ws.id}`));
  }
}

const CHANGES_FILES = new Set(['edit_file', 'write_file', 'run_command']);

/** What the agent hears when a paused job goes on. */
const CARRY_ON: Partial<Record<PauseReason, string>> = {
  limit: 'The user has added money. Carry on with the agreed items.',
  repeat: 'The user wants you to go on. You were making the same call again and again, so try another way.',
  user: 'The user paused the job and has now started it again. A command that was running then was stopped. Carry on with the agreed items.',
  restart: 'The job was interrupted, and your last step may be half done. Check the files before you go on with the agreed items.',
};

/** The only step with a network, in a container of its own. Ask the user before calling this. */
export async function installPackages({ docker, image, ws }: Prepared, command: string, signal?: AbortSignal): Promise<CommandResult> {
  const box = await Sandbox.start(docker, image, ws, true);
  try {
    return await box.run(command, { timeoutMs: INSTALL_TIMEOUT, signal });
  } finally {
    await box.remove();
  }
}

export function judge(before: TestRun, after: TestRun): string {
  if (!after) return 'Not verified';
  if (after.passed) return 'Tests pass';
  return before?.passed ? 'Tests fail. They passed before this job' : 'Tests fail. They also failed before this job';
}

/** Leaves no trace: container, worktree, branch and job folder. */
export async function undoJob(id: string, home?: string): Promise<Workspace> {
  const ws = await loadWorkspace(id, home);
  await removeContainers(await connectDocker(), id);
  await removeWorkspace(ws);
  return ws;
}
