import * as fs from 'node:fs/promises';
import { jsonSchema, tool, type ModelMessage } from 'ai';
import { z } from 'zod';
import type { Micros } from '@lowball/core/money.ts';
import { runLoop, type LoopEvent, type LoopResult } from './agent/loop.ts';
import { DATA_RULE } from './agent/prompt.ts';
import { runTool, toolDefinitions } from './agent/tools.ts';
import { DealMeter, fixedBytes } from './meter.ts';
import { openModel, type Connection, type Worker } from './models.ts';
import type { Sandbox } from './sandbox.ts';
import { oneLine } from './text.ts';
import { listWorkFiles, resolveInside, type Workspace } from './workspace.ts';

const MAX_STEPS = 8;
const MAX_OUTPUT = 3_000;
const LISTED_FILES = 150;
const LIKELY_FILES = 8;
/** Says how to install and test. The scout always needs these, so they are in its first message. */
const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'setup.cfg', 'Makefile', 'go.mod', 'Cargo.toml', 'Gemfile'];
const MANIFEST_CHARS = 3_000;

/** Long text is cut instead of refused, because a refusal costs one more call. */
export const line = (max: number) => z.string().transform((text) => oneLine(text, max));
/**
 * Models often send a list as text: as JSON inside a string, or as one plain sentence. The content
 * is fine, so it is not worth another call. `split` is for lists of names, such as "a.js, b.js".
 */
export function asList(value: unknown, split = false): unknown {
  if (value === null || value === undefined) return [];
  if (typeof value !== 'string') return value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Not JSON, so it is plain text.
  }
  return (split ? value.split(/[\n,]/) : [value]).map((part) => part.trim()).filter(Boolean);
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Models write "no command" in many ways. */
const command = z.string().nullish().transform((text) => {
  const clean = oneLine(text ?? '', 200);
  return /^(|null|none|n\/a|no|-)$/i.test(clean) ? null : clean;
});

export const Brief = z.object({
  summary: line(600).describe('What the job is about in this repo, and the likely cause or place'),
  stack: line(120).describe('Language, framework and test tool'),
  installCommand: command.describe('Installs packages from the lockfile with scripts off, such as "npm ci --ignore-scripts". null if there is no lockfile or nothing to install'),
  testCommand: command.describe('Runs the tests, such as "npm test". null if there are no tests'),
  likelyFiles: z.array(z.string()).transform((files) => files.slice(0, LIKELY_FILES)).describe(`Up to ${LIKELY_FILES} files that matter for this job, most important first`),
  risks: z.array(line(200)).transform((risks) => risks.slice(0, 5)).describe('What could go wrong. Can be empty'),
});
export type Brief = z.output<typeof Brief>;

export const readBrief = (input: unknown) =>
  Brief.safeParse(isRecord(input) ? { ...input, likelyFiles: asList(input.likelyFiles, true), risks: asList(input.risks) } : input);

/**
 * A tool whose input our own code checks. The SDK only shows the schema to the model, so a wrong
 * input comes to us as it is, and the answer can say exactly what to fix.
 */
export const answerTool = (description: string, schema: z.ZodType, example: unknown) =>
  tool({
    description: `${description} Example of the input: ${JSON.stringify(example)}`,
    inputSchema: jsonSchema(z.toJSONSchema(schema, { io: 'input' }) as Parameters<typeof jsonSchema>[0]),
  });

const EXAMPLE = {
  summary: 'Prices are rounded per line, so totals are off by a cent. The rounding is in src/total.js.',
  stack: 'JavaScript, node:test',
  installCommand: null,
  testCommand: 'npm test',
  likelyFiles: ['src/total.js', 'test/total.test.js'],
  risks: ['Invoices also use this rounding'],
};

const tools = {
  list_files: toolDefinitions.list_files,
  read_file: toolDefinitions.read_file,
  search: toolDefinitions.search,
  submit_brief: answerTool('Send your brief. Call this once, as soon as you know enough.', Brief, EXAMPLE),
};

const INSTRUCTIONS = `You are a scout. Other models will bid on a coding job in this repo, and they only see what you write. Look around and send a short brief with submit_brief.

- You can only read. Do not solve the job.
- You have ${MAX_STEPS} replies at most, and each one costs money. Two or three are usually enough.
- Call several tools in one reply: read all the files you want at once, not one after the other.
- You already have the list of files, so start with read_file or search.
- Find the files that matter for the job, how to run the tests, and whether packages must be installed first.
- Name only commands and files that you have seen in this repo.

${DATA_RULE}`;

export type ScoutResult = { result: LoopResult<Brief>; spent: Micros };

export async function scout(options: {
  job: string;
  ws: Workspace;
  sandbox: Pick<Sandbox, 'run'>;
  worker: Worker;
  connection: Connection;
  limit: Micros;
  retryDelayMs?: number | undefined;
  resume?: { messages: ModelMessage[]; steps: number } | undefined;
  signal?: AbortSignal | undefined;
  onEvent?: (event: LoopEvent) => void;
  /** What scouting has cost so far, with the hold of a call that is under way. Save it: the server can stop at any time. */
  onSpend?: (spent: Micros) => void;
}): Promise<ScoutResult> {
  const { job, ws, sandbox, worker, signal, onEvent, retryDelayMs } = options;
  const files = await listWorkFiles(ws, '.');
  const more = files.length - LISTED_FILES;
  const listed = files.slice(0, LISTED_FILES).join('\n');
  let task = `# The job\n${job}\n\n# ${more > 0 ? 'Some of the files' : 'All files'} in the repo\n${listed}`;
  if (more > 0) task += `\n[${more} more files. Use list_files on a folder to see them.]`;
  for (const file of MANIFESTS.filter((name) => files.includes(name))) {
    const { ok, output } = await runTool({ ws, sandbox, items: [], signal }, 'read_file', { path: file });
    if (ok) task += `\n\n# ${file}\n${output.slice(0, MANIFEST_CHARS)}`;
  }

  const open = openModel(worker, options.connection);
  const meter = new DealMeter({
    limit: options.limit,
    prices: worker.prices,
    fixedBytes: await fixedBytes(INSTRUCTIONS, tools),
    testPrices: worker.free,
    wallet: open.wallet,
  });
  meter.onChange = () => options.onSpend?.(meter.spent + meter.reserved);
  const result = await runLoop<Brief>({
    ...open,
    instructions: INSTRUCTIONS,
    task,
    tools,
    meter,
    maxSteps: MAX_STEPS,
    maxOutputTokens: MAX_OUTPUT,
    words: { idle: 'Send your brief with submit_brief now.', wrapUp: 'Call submit_brief now, with what you know.' },
    runTool: async (name, input) => {
      if (name !== 'submit_brief') {
        const { ok, output } = await runTool({ ws, sandbox, items: [], signal }, Object.hasOwn(tools, name) ? name : '', input);
        return { ok, output };
      }
      const brief = readBrief(input);
      if (!brief.success) return { ok: false, output: `${z.prettifyError(brief.error)}\nCall submit_brief again. Example: ${JSON.stringify(EXAMPLE)}` };
      const { installCommand } = brief.data;
      return {
        ok: true,
        output: 'Thank you.',
        finish: {
          ...brief.data,
          installCommand: installCommand && canInstall(installCommand, files) ? installCommand : null,
          likelyFiles: await realFiles(ws, brief.data.likelyFiles),
        },
      };
    },
    signal,
    ...(onEvent && { onEvent }),
    ...(retryDelayMs !== undefined && { retryDelayMs }),
    resume: options.resume,
  });
  return { result, spent: meter.spent };
}

/** `npm ci` always fails without a lockfile, and scouts suggest it anyway. */
const canInstall = (command: string, files: string[]) =>
  !/^npm ci\b/.test(command) || files.includes('package-lock.json') || files.includes('npm-shrinkwrap.json');

/** A scout can name a file that is not there, or one that no model may see. Those are left out. */
async function realFiles(ws: Workspace, files: string[]): Promise<string[]> {
  const real = new Set<string>();
  for (const file of files) {
    const found = await resolveInside(ws, file, 'read').catch(() => null);
    if (found && (await fs.stat(found.full).catch(() => null))?.isFile()) real.add(found.rel);
  }
  return [...real];
}
