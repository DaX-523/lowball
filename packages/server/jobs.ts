import type Docker from 'dockerode';
import type { LanguageModel, ModelMessage } from 'ai';
import { dollarsToMicros } from '@lowball/core/money.ts';
import { runLoop, type LoopEnd, type LoopEvent } from './agent/loop.ts';
import { buildInstructions } from './agent/prompt.ts';
import { runTool, toolDefinitions, type Item } from './agent/tools.ts';
import type { CallUsage, Meter } from './meter.ts';
import { connectDocker, ensureImage, removeContainers, Sandbox, SandboxError, type CommandResult } from './sandbox.ts';
import {
  createWorkspace,
  diffWorkspace,
  loadWorkspace,
  removeWorkspace,
  type Change,
  type Workspace,
} from './workspace.ts';

const INSTALL_TIMEOUT = 10 * 60_000;

/**
 * Stands in for the real meter while the command line has no deals, and so no limit. It only looks
 * at money already spent, so the last call can go over the cap. It stops a runaway loop.
 */
export class SpendCap implements Meter {
  spentMicros = 0;
  readonly capMicros: number;

  constructor(capMicros: number) {
    this.capMicros = capMicros;
  }

  reserve(_messages: ModelMessage[], maxOutputTokens: number): number | null {
    return this.spentMicros >= this.capMicros ? null : maxOutputTokens;
  }

  settle(usage: CallUsage | null): void {
    if (usage?.cost !== undefined) this.spentMicros += dollarsToMicros(usage.cost);
  }

  outlook(): { low: boolean; calls: number } {
    return { low: false, calls: 99 };
  }

  overflow(): number {
    return 0;
  }
}

export type JobEvent =
  | LoopEvent
  | { type: 'note'; text: string }
  | { type: 'baseline'; result: TestRun };

export type TestRun = { passed: boolean; result: CommandResult } | null;

export type JobOptions = {
  repo: string;
  job: string;
  testCommand: string | null;
  installCommand?: string | null;
  /** Must return true before anything is installed. This is the only step with a network. */
  confirmInstall?: (command: string) => Promise<boolean>;
  model: LanguageModel;
  cacheMarkers?: boolean;
  capMicros?: number;
  home?: string;
  signal?: AbortSignal | undefined;
  onEvent?: (event: JobEvent) => void;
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
  spentMicros: number;
};

export async function runJob(options: JobOptions): Promise<JobResult> {
  const { testCommand, installCommand, signal, onEvent = () => {} } = options;
  const note = (text: string) => onEvent({ type: 'note', text });

  // Check Docker before touching the repo, so a missing Docker leaves nothing behind.
  const docker = await connectDocker();
  const image = await ensureImage(docker, () => note('Building the sandbox image. This happens once.'));

  const { ws, dirty } = await createWorkspace(options.repo, options.home);
  note(`Job ${ws.id} works in its own copy, on branch ${ws.branch}`);
  if (dirty) note('This repo has uncommitted changes. The job starts from the last commit, without them.');
  if (ws.hidden.length > 0) note(`Hidden from the agent: ${ws.hidden.join(', ')}`);

  let sandbox: Sandbox | null = null;
  let agentStarted = false;
  try {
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

    const items: Item[] = [{ id: 'job', title: options.job }];
    const meter = new SpendCap(options.capMicros ?? 250_000);
    agentStarted = true;
    const { end, steps } = await runLoop({
      model: options.model,
      cacheMarkers: options.cacheMarkers ?? false,
      instructions: buildInstructions({ items, notIncluded: [], testCommand }),
      task: options.job,
      tools: toolDefinitions,
      runTool: (name, input) => runTool({ ws, sandbox: box, items, signal }, name, input),
      meter,
      onEvent,
      signal,
    });

    // The agent saying "tests pass" proves nothing, so we run them ourselves.
    // If the sandbox itself broke, the work is still worth showing, as "Not verified".
    const after = signal?.aborted
      ? null
      : await test().catch((error: unknown) => {
          if (error instanceof SandboxError) return null;
          throw error;
        });
    const { patch, files } = await diffWorkspace(ws);
    return { ws, end, steps, before, after, verdict: judge(before, after), patch, files, spentMicros: meter.spentMicros };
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

async function install(docker: Docker, image: string, ws: Workspace, command: string, options: JobOptions): Promise<void> {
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
  return before?.passed ? 'Tests fail. They passed before this job.' : 'Tests fail. They also failed before this job.';
}

/** Leaves no trace: container, worktree, branch and job folder. */
export async function undoJob(id: string, home?: string): Promise<Workspace> {
  const ws = await loadWorkspace(id, home);
  await removeContainers(await connectDocker(), id);
  await removeWorkspace(ws);
  return ws;
}
