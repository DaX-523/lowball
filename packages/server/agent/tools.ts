import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { constants } from 'node:fs';
import { tool } from 'ai';
import { z } from 'zod';
import { SandboxError, type Sandbox } from '../sandbox.ts';
import { listWorkFiles, resolveInside, WorkspaceError, type Workspace } from '../workspace.ts';

/** One piece of agreed work. */
export type Item = { id: string; title: string };

/** Exactly what `finish` expects for these items. Models copy an example more reliably than a schema. */
export const finishExample = (items: Item[]): string =>
  JSON.stringify({ summary: 'What you changed and why', items: items.map(({ id }) => ({ id, status: 'done', note: 'How you checked it' })) });

const LIST_LINES = 300;
const READ_LINES = 400;
const READ_CHARS = 40_000;
const LINE_CHARS = 2_000;
const SEARCH_MATCHES = 100;
const FILE_BYTES = 5 * 1024 * 1024;
const WRITE_BYTES = 200 * 1024;

const file = z.string().describe('Path relative to the repo root');
/** Some models send an empty path when they mean the whole repo. */
const folder = z.string().default('.').transform((path) => path.trim() || '.');

export const schemas = {
  list_files: z.object({
    path: folder.describe('Folder relative to the repo root'),
  }),
  read_file: z.object({
    path: file,
    start: z.number().int().min(1).default(1).describe('First line to read, counting from 1'),
    end: z.number().int().min(1).optional().describe(`Last line to read. At most ${READ_LINES} lines per call`),
  }),
  search: z.object({
    pattern: z.string().min(1).describe('Regular expression, ripgrep syntax'),
    path: folder.describe('File or folder to search in'),
  }),
  edit_file: z.object({
    path: file,
    old_text: z.string().min(1).describe('Exact text to replace. It must appear exactly once in the file'),
    new_text: z.string().describe('Text to put in its place'),
  }),
  write_file: z.object({ path: file, content: z.string() }),
  run_command: z.object({ command: z.string().min(1).describe('Shell command, run from the repo root') }),
  finish: z.object({
    summary: z.string().describe('What you changed and why, in a few plain sentences'),
    items: z.array(
      z.object({
        id: z.string().describe('The id from the list of agreed items'),
        status: z.enum(['done', 'partial', 'not_done']),
        note: z.string().optional(),
      }),
    ).describe('One entry for each agreed item'),
  }),
};

export type ToolName = keyof typeof schemas;
export type FinishReport = z.infer<typeof schemas.finish>;

const FINISH = 'End the job. Call this once, when the agreed items are done or you cannot go further.';

/** No `execute` here: the SDK returns after one model call, and our own loop runs the tools. */
export const toolDefinitions = {
  list_files: tool({
    description: `List files under a folder. Ignored files are left out. At most ${LIST_LINES} lines.`,
    inputSchema: schemas.list_files,
  }),
  read_file: tool({
    description: 'Read a range of lines from a text file. Each line starts with its number and a tab, which are not part of the file.',
    inputSchema: schemas.read_file,
  }),
  search: tool({
    description: `Search file contents with a regular expression. At most ${SEARCH_MATCHES} matches.`,
    inputSchema: schemas.search,
  }),
  edit_file: tool({
    description: 'Change a file: replace one exact piece of text. Fails unless old_text appears exactly once.',
    inputSchema: schemas.edit_file,
  }),
  write_file: tool({
    description: 'Create a file, or replace all of its content. For small changes to an existing file, use edit_file.',
    inputSchema: schemas.write_file,
  }),
  run_command: tool({
    description: 'Run tests, builds and other checks in the sandbox. Do not change files with it: use edit_file or write_file for that. No network, no git, 120 seconds at most. Background processes are killed when it ends.',
    inputSchema: schemas.run_command,
  }),
  finish: tool({
    description: `${FINISH} Example of the exact input: ${finishExample([{ id: 'the-item-id', title: '' }])}`,
    inputSchema: schemas.finish,
  }),
};

/** The same tools, with an example of `finish` that has the ids of this deal in it. */
export const toolsFor = (items: Item[]): typeof toolDefinitions => ({
  ...toolDefinitions,
  finish: tool({ description: `${FINISH} Example of the exact input: ${finishExample(items)}`, inputSchema: schemas.finish }),
});

export type ToolOutcome<R = FinishReport> = { ok: boolean; output: string; finish?: R };

export type ToolContext = {
  ws: Workspace;
  sandbox: Pick<Sandbox, 'run'>;
  items: Item[];
  signal?: AbortSignal | undefined;
};

/** A problem the model can fix. It goes back to the model as text and never ends the job. */
class ToolError extends Error {}

export async function runTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolOutcome> {
  try {
    if (!Object.hasOwn(schemas, name)) throw new ToolError(`There is no tool called "${name}"`);
    const parsed = schemas[name as ToolName].safeParse(input);
    if (!parsed.success) throw new ToolError(`Wrong input for ${name}: ${z.prettifyError(parsed.error)}`);
    if (name === 'finish') return checkFinish(ctx, parsed.data as FinishReport);
    const run = handlers[name as keyof typeof handlers] as (ctx: ToolContext, input: unknown) => Promise<string>;
    return { ok: true, output: await run(ctx, parsed.data) };
  } catch (error) {
    // A broken sandbox is not the model's to fix. Retrying would only spend money.
    if (error instanceof SandboxError) throw error;
    if (error instanceof ToolError || error instanceof WorkspaceError) return { ok: false, output: error.message };
    const { code, message } = error as NodeJS.ErrnoException;
    // Disk errors (no permission, disk full) are worth telling the model about. The message
    // can hold a path on the user's machine, so only the code is passed on.
    if (code) return { ok: false, output: `${name} failed: ${code}` };
    return { ok: false, output: `${name} failed: ${message}` };
  }
}

const handlers = {
  async list_files(ctx: ToolContext, input: z.infer<typeof schemas.list_files>) {
    const { rel, full } = await resolveInside(ctx.ws, input.path, 'read');
    const stat = await fs.stat(full).catch(() => null);
    if (!stat) throw new ToolError(`There is no folder at ${input.path}`);
    const files = await listWorkFiles(ctx.ws, rel || '.');
    if (files.length === 0) return 'No files here.';
    const more = files.length - LIST_LINES;
    const lines = files.slice(0, LIST_LINES).join('\n');
    return more > 0 ? `${lines}\n[${more} more files. List a smaller folder to see them.]` : lines;
  },

  async read_file(ctx: ToolContext, input: z.infer<typeof schemas.read_file>) {
    const { full } = await resolveInside(ctx.ws, input.path, 'read');
    const lines = (await readText(full, input.path)).split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length === 0) return 'The file is empty.';
    if (input.start > lines.length) throw new ToolError(`${input.path} has only ${lines.length} lines`);
    const last = Math.min(input.end ?? Infinity, input.start + READ_LINES - 1, lines.length);
    if (last < input.start) throw new ToolError('end comes before start');

    let text = '';
    let line = input.start;
    for (; line <= last; line++) {
      const content = lines[line - 1]!;
      const shown = content.length > LINE_CHARS ? `${content.slice(0, LINE_CHARS)} [line cut]` : content;
      if (text.length + shown.length > READ_CHARS) break;
      text += `${line}\t${shown}\n`;
    }
    const shownTo = line - 1;
    return shownTo < lines.length ? `${text}[Lines ${input.start} to ${shownTo} of ${lines.length}]` : text;
  },

  async search(ctx: ToolContext, input: z.infer<typeof schemas.search>) {
    const { rel } = await resolveInside(ctx.ws, input.path, 'read');
    // Ripgrep runs in the sandbox, where private files are already empty. The pattern is passed
    // as an argument, never as shell text.
    const script = `set -o pipefail; rg "$@" | head -n ${SEARCH_MATCHES + 1}`;
    const flags = ['--line-number', '--no-heading', '--with-filename', '--color=never', '--hidden',
      '--no-require-git', '--max-columns=300', '--max-columns-preview', '--sort=path', '--glob=!.git'];
    const result = await ctx.sandbox.run(
      ['bash', '-c', script, 'search', ...flags, '--regexp', input.pattern, '--', rel || '.'],
      { timeoutMs: 30_000, signal: ctx.signal, keepBytes: 64 * 1024 },
    );
    if (result.stopped) throw new ToolError('The search took too long. Search a smaller folder.');
    const lines = result.output.split('\n').filter(Boolean).map((line) => line.replace(/^\.\//, ''));
    if (result.exitCode === 1 && lines.length === 0) return 'No matches.';
    // 141 means `head` had enough and closed the pipe, which is fine.
    if (result.exitCode !== 0 && result.exitCode !== 141) throw new ToolError(`Search failed: ${result.output.trim()}`);
    if (lines.length <= SEARCH_MATCHES) return lines.join('\n');
    return `${lines.slice(0, SEARCH_MATCHES).join('\n')}\n[More than ${SEARCH_MATCHES} matches. Narrow the search.]`;
  },

  async edit_file(ctx: ToolContext, input: z.infer<typeof schemas.edit_file>) {
    const { full, rel } = await resolveInside(ctx.ws, input.path, 'read');
    const text = await readText(full, input.path);
    const at = text.indexOf(input.old_text);
    if (at === -1) throw new ToolError(`old_text was not found in ${rel}. Read the file and copy the text exactly.`);
    if (text.indexOf(input.old_text, at + 1) !== -1) {
      throw new ToolError(`old_text appears more than once in ${rel}. Add more lines around it so it matches one place.`);
    }
    if (input.old_text === input.new_text) throw new ToolError('old_text and new_text are the same');
    const next = text.slice(0, at) + input.new_text + text.slice(at + input.old_text.length);
    await fs.writeFile(full, next);
    return `Edited ${rel} at line ${text.slice(0, at).split('\n').length}.`;
  },

  async write_file(ctx: ToolContext, input: z.infer<typeof schemas.write_file>) {
    const { full, rel } = await resolveInside(ctx.ws, input.path, 'write');
    const size = Buffer.byteLength(input.content);
    if (size > WRITE_BYTES) throw new ToolError(`That is ${size} bytes. The most one file can be is ${WRITE_BYTES}.`);
    const before = await fs.lstat(full).catch(() => null);
    if (before && !before.isFile()) throw new ToolError(`${rel || '.'} is not a regular file`);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, input.content);
    return `${before ? 'Replaced' : 'Created'} ${rel} (${size} bytes).`;
  },

  async run_command(ctx: ToolContext, input: z.infer<typeof schemas.run_command>) {
    const result = await ctx.sandbox.run(input.command, { signal: ctx.signal });
    const status =
      result.stopped === 'timeout' ? 'Stopped after 120 seconds.'
      : result.stopped ? 'Stopped: the job was cancelled.'
      : `Exit code ${result.exitCode}.`;
    return `${status}\n${result.output || '(no output)'}`;
  },
};

/** Only regular files: opening a named pipe that a command left behind would hang the server. */
async function readText(full: string, given: string): Promise<string> {
  const stat = await fs.stat(full).catch(() => null);
  if (!stat) throw new ToolError(`There is no file at ${given}`);
  if (stat.isDirectory()) throw new ToolError(`${given} is a folder. Use list_files.`);
  if (!stat.isFile()) throw new ToolError(`${given} is not a regular file`);
  if (stat.size > FILE_BYTES) throw new ToolError(`${given} is too big to open (${stat.size} bytes). Use search.`);
  const bytes = await fs.readFile(full, { flag: constants.O_RDONLY | constants.O_NONBLOCK });
  try {
    // `fatal` refuses binary files, and `ignoreBOM` keeps the marker so an edit does not drop it.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ToolError(`${given} is not a text file`);
  }
}

function checkFinish(ctx: ToolContext, report: FinishReport): ToolOutcome {
  const missing = ctx.items.filter((item) => !report.items.some((entry) => entry.id === item.id));
  if (missing.length > 0) {
    const got = report.items.map((entry) => entry.id).join(', ') || 'none';
    throw new ToolError(
      `Give a status for every agreed item. Missing: ${missing.map((item) => item.id).join(', ')}. You sent: ${got}. ` +
      `Call finish again with input like this: ${finishExample(ctx.items)}`,
    );
  }
  return { ok: true, output: 'Job ended.', finish: report };
}
