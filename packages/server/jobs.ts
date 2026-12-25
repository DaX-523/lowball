import type Docker from 'dockerode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Micros } from '@lowball/core/money.ts';
import type { ModelPrices, Quote } from '@lowball/core/pricing.ts';
import { runLoop, type LoopEnd, type LoopEvent, type LoopResult, type PauseReason } from './agent/loop.ts';
import { buildInstructions, buildTask } from './agent/prompt.ts';
import { runTool, toolsFor, type Item, type ToolContext } from './agent/tools.ts';
import { saveRatio } from './calibration.ts';
import { DealMeter, fixedBytes, type ReserveMiss } from './meter.ts';
import type { OpenModel } from './models.ts';
import { connectDocker, ensureImage, removeContainers, Sandbox, SandboxError, type CommandResult } from './sandbox.ts';
import type { Brief } from './scout.ts';
import {
  createWorkspace,
  diffWorkspace,
  loadWorkspace,
  removeWorkspace,
  type Change,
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

export type JobEvent =
  | LoopEvent
  | { type: 'note'; text: string }
  | { type: 'baseline'; result: TestRun }
  | { type: 'meter'; spent: Micros; limit: Micros };

export type TestRun = { passed: boolean; result: CommandResult } | null;

export type Pause = { reason: PauseReason; why?: string; spent: Micros; limit: Micros };
export type PauseChoice = { do: 'add'; amount: Micros } | { do: 'again' } | { do: 'stop' };

/** A job with its own copy of the repo, but no deal yet. */
export type Prepared = { docker: Docker; image: string; ws: Workspace };

export type DealOptions = {
  testCommand: string | null;
  installCommand?: string | null;
  /** Must return true before anything is installed. This is the only step with a network. */
  confirmInstall?: (command: string) => Promise<boolean>;
  open: OpenModel;
  home?: string | undefined;
  signal?: AbortSignal | undefined;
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
};

/** Checks Docker before touching the repo, so a missing Docker leaves nothing behind. */
export async function prepareJob(repo: string, options: { home?: string | undefined; note?: (text: string) => void } = {}): Promise<Prepared> {
  const { home, note = () => {} } = options;
  const docker = await connectDocker();
  const image = await ensureImage(docker, () => note('Building the sandbox image. This happens once.'));
  const { ws, dirty } = await createWorkspace(repo, home);
  note(`Job ${ws.id} works in its own copy, on branch ${ws.branch}`);
  if (dirty) note('This repo has uncommitted changes. The job starts from the last commit, without them.');
  if (ws.hidden.length > 0) note(`Hidden from the models: ${ws.hidden.join(', ')}`);
  return { docker, image, ws };
}

/** The first message for the agent: the job, the brief and the start of each likely file. */
export async function firstMessage(job: string, brief: Brief, ctx: ToolContext): Promise<string> {
  const files: Array<{ path: string; text: string }> = [];
  let left = FILES_BYTES;
  for (const file of brief.likelyFiles) {
    const { ok, output } = await runTool(ctx, 'read_file', { path: file });
    if (!ok) continue;
    const text = cutLines(output, Math.min(FILE_BYTES, left));
    if (!text) break;
    files.push({ path: file, text });
    left -= Buffer.byteLength(text);
  }
  return buildTask(job, brief, files);
}

/** Whole lines only, with a note that says how to read the rest. */
function cutLines(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  const kept = Buffer.from(text).subarray(0, Math.max(0, maxBytes - 80)).toString('utf8');
  const lines = kept.slice(0, kept.lastIndexOf('\n') + 1);
  const last = /(\d+)\t[^\n]*\n$/.exec(lines)?.[1];
  return last ? `${lines}[Cut here. Use read_file with start ${Number(last) + 1} for the rest.]` : '';
}

/** Does the agreed work. The model may change files, but only our own code decides if the tests pass. */
export async function runDeal({ docker, image, ws }: Prepared, deal: Deal, options: DealOptions): Promise<JobResult> {
  const { testCommand, installCommand, signal, retryDelayMs, onEvent = () => {}, onPause = async () => ({ do: 'stop' }) } = options;
  const note = (text: string) => onEvent({ type: 'note', text });
  const { items } = deal;

  let sandbox: Sandbox | null = null;
  let agentStarted = false;
  try {
    await saveDeal(ws, deal, deal.limit);
    if (installCommand) await install(docker, image, ws, installCommand, options);
    sandbox = await Sandbox.start(docker, image, ws);
    const box = sandbox;
    const test = async (): Promise<TestRun> => {
      if (!testCommand) return null;
      const result = await box.run(testCommand, { signal });
      return { passed: result.exitCode === 0, result };
    };

    const before = await test();
    onEvent({ type: 'baseline', result: before });

    const instructions = buildInstructions({ items, notIncluded: deal.notIncluded, testCommand });
    const tools = toolsFor(items);
    const meter = new DealMeter({
      limit: deal.limit,
      prices: deal.prices,
      fixedBytes: await fixedBytes(instructions, tools),
      testPrices: options.open.free,
      ...(deal.replyTokens !== undefined && { replyTokens: deal.replyTokens }),
    });
    const used: Record<string, number> = {};
    const listen = (event: LoopEvent) => {
      if (event.type === 'step' && event.tool) used[event.tool] = (used[event.tool] ?? 0) + 1;
      onEvent(event);
      if (event.type === 'usage') onEvent({ type: 'meter', spent: meter.spent, limit: meter.limit });
    };

    agentStarted = true;
    let result: LoopResult | undefined;
    while (true) {
      result = await runLoop({
        ...options.open,
        instructions,
        task: deal.task,
        tools,
        runTool: (name, input) => runTool({ ws, sandbox: box, items, signal }, name, input),
        meter,
        onEvent: listen,
        signal,
        ...(retryDelayMs !== undefined && { retryDelayMs }),
        resume: result,
      });
      const { end, messages } = result;
      if (end.status !== 'paused') break;
      const choice = await onPause({ ...end, spent: meter.spent, limit: meter.limit });
      if (choice.do === 'stop') break;
      if (choice.do === 'add') {
        meter.addMoney(choice.amount);
        await saveDeal(ws, deal, meter.limit);
        messages.push({ role: 'user', content: 'The user has added money. Carry on with the agreed items.' });
      }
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
    if (end.status === 'finished' && deal.quote) await saveRatio(deal.model, meter.spent, deal.quote.mid, options.home);
    return {
      ws, end, steps, before, after, verdict: judge(before, after), patch, files,
      spent: meter.spent, limit: meter.limit, misses: meter.misses, tools: used,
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

/** Saved before any work starts. SQLite takes over in milestone 3. */
const saveDeal = (ws: Workspace, deal: Deal, limit: Micros) =>
  fs.writeFile(path.join(ws.jobDir, 'deal.json'), `${JSON.stringify({ ...deal, limit, agreedLimit: deal.limit }, null, 2)}\n`);

async function install(docker: Docker, image: string, ws: Workspace, command: string, options: DealOptions): Promise<void> {
  if (!(await options.confirmInstall?.(command))) throw new Error('Install was not approved, so the job did not start.');
  const box = await Sandbox.start(docker, image, ws, true);
  try {
    const result = await box.run(command, { timeoutMs: INSTALL_TIMEOUT, signal: options.signal });
    if (result.exitCode !== 0) throw new Error(`Install failed:\n${result.output}`);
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
